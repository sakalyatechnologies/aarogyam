//! The `aarogyam` binary: `serve` runs the HTTP API, `migrate` applies the database migrations,
//! `admin` and `outbox` are operator commands.

mod erase;

use std::path::PathBuf;
use std::sync::Arc;

use aarogyam_api::{AppState, DevTokens, Hosts, Insights, TokenCheck};
use aarogyam_app::accounts::{SignInAccounts as _, SupabaseAdmin};
use aarogyam_app::cloud_cost::CostPrices;
use aarogyam_app::cloud_monitoring::CloudMonitoring;
use aarogyam_app::files::{Files, LinkSigner, LocalDisk, Storage, SupabaseStorage};
use aarogyam_app::review_account;
use aarogyam_domain::access::PlatformRole;
use aarogyam_domain::client::ClientPolicy;
use aarogyam_domain::notification::OpenHours;
use aarogyam_domain::patient::Email;
use aarogyam_notify::cloudflare::{API_BASE, AccountId, WorkersApi};
use aarogyam_notify::push::{APNS_HOST, APNS_SANDBOX_HOST, Apns, FCM_HOST, Fcm};
use aarogyam_notify::whatsapp::{Costs, Meta};
use aarogyam_notify::{
    Notifier, PortalAddresses, PortalLinks, Push, PushSetup, WhatsappSetup, WorkersDev,
};
use aarogyam_server::config::{AuthMode, Config, EdgeHosts, FileBackend, InsightsSettings};
use anyhow::Context;
use axum::http::HeaderName;
use clap::{Parser, Subcommand};
use sakalya_auth::{JwtConfig, JwtVerifier};
use sakalya_config::Environment;
use sakalya_db::{Db, DbConfig};
use sakalya_http::{EdgeConfig, EdgeSecret};
use secrecy::ExposeSecret as _;

/// Aarogyam's API server.
#[derive(Debug, Parser)]
#[command(name = "aarogyam", version)]
struct Cli {
    /// TOML file with local defaults, skipped when missing. ARO_* environment variables win.
    #[arg(
        long,
        global = true,
        value_name = "FILE",
        default_value = "config/local.toml"
    )]
    config: PathBuf,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(Debug, Clone, Default, Subcommand)]
enum Command {
    /// Serve the HTTP API until SIGTERM or Ctrl-C (the default).
    #[default]
    Serve,
    /// Apply pending database migrations over the schema owner's connection, then exit.
    Migrate,
    /// Administration over the schema owner's connection.
    Admin {
        #[command(subcommand)]
        action: Admin,
    },
    /// Sakalya super admins (platform staff), over the schema owner's connection. They can't
    /// also belong to a clinic; support goes through support grants.
    Platform {
        #[command(subcommand)]
        action: Platform,
    },
    /// Lists records past their retention period, per class and clinic (a dry run: nothing is
    /// deleted or changed), over the schema owner's connection. See docs/decisions.md.
    Retention {
        /// Identifiers to show per clinic and class (0 to 20).
        #[arg(long, default_value_t = 3, value_parser = clap::value_parser!(i32).range(0..=20))]
        sample: i32,
        /// Refused: erasure is `aarogyam erase`.
        #[arg(long)]
        apply: bool,
    },
    /// Erases patient records past their clinic's retention period and not on legal hold (a dry
    /// run unless --apply), over the schema owner's connection. See docs/decisions.md.
    Erase {
        /// The clinic's slug; required with --apply.
        #[arg(long)]
        clinic: Option<String>,
        /// Erase, instead of listing what would be erased.
        #[arg(long)]
        apply: bool,
        /// Where to append the erasure log (JSON lines of ids); required with --apply. Keep it
        /// outside the database: it is replayed after a restore.
        #[arg(long)]
        log_file: Option<PathBuf>,
        /// Erase again every patient an erasure log names (after a restore from backup).
        #[arg(long, value_name = "LOG_FILE")]
        replay: Option<PathBuf>,
    },
    /// The outgoing-message queue.
    Outbox {
        #[command(subcommand)]
        action: Outbox,
    },
}

#[derive(Debug, Clone, Subcommand)]
enum Platform {
    /// Make someone platform staff (or change their role). Finds or creates their Supabase
    /// sign-in account (needs the Supabase URL and secret key) unless --auth-uid is given, and
    /// their user record. Refused for anyone with an active clinic membership.
    Grant {
        /// Their sign-in email address.
        email: String,
        /// Console role: owner, support, onboarding or analyst.
        #[arg(long)]
        role: String,
        /// Their Supabase Auth user id, to skip the Supabase lookup.
        #[arg(long)]
        auth_uid: Option<uuid::Uuid>,
        /// Their name as the console shows it; defaults to the part of the email before the @.
        #[arg(long)]
        name: Option<String>,
    },
    /// End someone's platform access. Refused for the last active owner.
    Revoke {
        /// Their sign-in email address.
        email: String,
    },
    /// List platform staff.
    List,
}

#[derive(Debug, Clone, Subcommand)]
enum Outbox {
    /// Makes new clinics' portal addresses work, then delivers due messages, once or every
    /// --every seconds until Ctrl-C. A scheduler (cron, a Cloud Run job) runs this where no
    /// HTTP scheduler calls the API.
    Drain {
        /// Repeat every this many seconds instead of once.
        #[arg(long, value_name = "SECONDS")]
        every: Option<u64>,
    },
    /// Queues every clinic's portal address again (or one clinic's) and makes them work now:
    /// the backfill for clinics created before this job, or a retry after fixing a failure.
    Addresses {
        /// Only this clinic, by slug.
        #[arg(long)]
        clinic: Option<String>,
    },
}

#[derive(Debug, Clone, Subcommand)]
enum Admin {
    /// Make someone an active member of a clinic, such as its first owner when the clinic was
    /// not created from the console. Finds or creates their Supabase sign-in account unless
    /// --auth-uid is given.
    AddMember {
        /// The clinic's slug, such as `sunrise`.
        #[arg(long)]
        clinic: String,
        /// Their sign-in email address.
        #[arg(long)]
        email: String,
        /// Role key, such as `owner`, `doctor` or `front_desk`.
        #[arg(long, default_value = "owner")]
        role: String,
        /// Their Supabase Auth user id, to skip the Supabase lookup.
        #[arg(long)]
        auth_uid: Option<uuid::Uuid>,
        /// Their name as the clinic shows it; defaults to the part of the email before the @.
        #[arg(long)]
        name: Option<String>,
    },
    /// Set up the app-store reviewer's sign-in: an active owner of a synthetic demo clinic
    /// (sunrise, lotus, suhasyadental or review) who signs in with the password in the environment variable
    /// `AAROGYAM_REVIEW_PASSWORD` (at least 16 characters; never printed or logged). Refused for any
    /// other clinic and for platform staff.
    ReviewAccount {
        /// The demo clinic's slug: `sunrise`, `lotus`, `suhasyadental` or `review`.
        #[arg(long)]
        clinic: String,
        /// The reviewer's sign-in email address.
        #[arg(long)]
        email: String,
        /// Their name as the clinic shows it; defaults to the part of the email before the @.
        #[arg(long)]
        name: Option<String>,
    },
    /// End the reviewer's access after review: their membership becomes `left` and their
    /// Supabase password becomes a random value nobody sees.
    ReviewAccountOff {
        /// The demo clinic's slug.
        #[arg(long)]
        clinic: String,
        /// The reviewer's sign-in email address.
        #[arg(long)]
        email: String,
    },
    /// How long a clinic keeps patient records: 7 (the default) to 50 years, or --default.
    RetentionYears {
        /// The clinic's slug.
        #[arg(long)]
        clinic: String,
        /// Years after the last visit, appointment or bill.
        #[arg(long, value_parser = clap::value_parser!(u8).range(7..=50), conflicts_with = "default")]
        years: Option<u8>,
        /// Go back to the default.
        #[arg(long)]
        default: bool,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let config = Config::load(&cli.config).context("could not load the configuration")?;
    sakalya_telemetry::init(&config.telemetry).context("could not start telemetry")?;
    match cli.command.unwrap_or_default() {
        Command::Serve => serve(config).await,
        Command::Migrate => migrate(config).await,
        Command::Admin { action } => admin(config, action).await,
        Command::Platform { action } => platform(config, action).await,
        Command::Retention { sample, apply } => retention(&config, sample, apply).await,
        Command::Erase {
            clinic,
            apply,
            log_file,
            replay,
        } => {
            let args = erase::EraseArgs {
                clinic,
                apply,
                log_file,
                replay,
            };
            let storage = if args.apply || args.replay.is_some() {
                Some(file_storage(
                    &config,
                    config.environment == Environment::Local,
                )?)
            } else {
                None
            };
            erase::run(&owner_db(&config)?, storage.as_deref(), args).await
        }
        Command::Outbox {
            action: Outbox::Drain { every },
        } => drain(config, every).await,
        Command::Outbox {
            action: Outbox::Addresses { clinic },
        } => addresses(config, clinic.as_deref()).await,
    }
}

/// Serves the API until a shutdown signal, then drains in-flight requests.
///
/// The pool connects on first use, so the server starts while the database is briefly down.
async fn serve(config: Config) -> anyhow::Result<()> {
    tracing::info!(
        environment = %config.environment,
        version = env!("CARGO_PKG_VERSION"),
        "starting"
    );
    let local = config.environment == Environment::Local;
    config.auth.ensure_allowed(config.environment)?;
    let storage = file_storage(&config, local)?;
    let tokens = token_check(&config, local).await?;
    let accounts = accounts(&config)?;
    let notifier = notifier(&config, local)?;
    let db = Db::connect_lazy(&config.db.api_config())
        .context("db.url is not a valid Postgres URL or the pool settings are invalid")?;
    verify_db_lockdown(&db).await?;
    // Open the warm connections now, so the first requests don't each wait for one.
    let warming = db.clone();
    tokio::spawn(async move {
        if let Err(error) = warming.warm().await {
            tracing::warn!(kind = %error.kind(), "could not open the warm database connections");
        }
    });
    let mut http = config.http.limits();
    let live_events = config.http.live_events;
    match config.http.edge_secret {
        Some(secret) => {
            let secret =
                EdgeSecret::new(secret).context("http.edge_secret must be at least 32 bytes")?;
            let mut edge = EdgeConfig::new(secret);
            if let Some(name) = &config.http.edge_host_header {
                let name = HeaderName::try_from(name.as_str())
                    .context("http.edge_host_header must be a valid header name")?;
                edge = edge.with_host_header(name);
            }
            http = http.with_edge(edge);
        }
        None => anyhow::ensure!(
            local,
            "http.edge_secret is required outside the local environment"
        ),
    }
    let learn_origin = learn_origin(config.hosts.learn_origin)?;
    let hosts = Hosts {
        portal_host_template: config.hosts.portal_host_template,
        console: config.hosts.console,
        app: config.hosts.app,
    };
    config.throttle.ensure_allowed(config.environment)?;
    let throttle = aarogyam_api::standard_throttle_with(config.throttle.bypass_token)
        .context("invalid throttle settings (a bypass token needs at least 32 bytes)")?;
    let clients = ClientPolicy::parse(
        &config.clients.min_versions,
        &config.clients.latest_versions,
    )
    .context("clients.min_versions and clients.latest_versions look like aarogyam-staff=0.1.0")?;
    let signer = if let Some(key) = config.files.signing_key {
        LinkSigner::new(key.expose_secret().as_bytes())
    } else {
        anyhow::ensure!(
            local,
            "files.signing_key is required outside the local environment"
        );
        LinkSigner::random()
    }
    .map_err(|error| anyhow::anyhow!("files.signing_key: {error}"))?;
    let files = Files::new(storage, signer);
    let mut state = AppState::new(db, http, tokens, hosts)
        .with_quality_dir(config.quality.dir)
        .with_live_events(live_events);
    if let Some(admin) = accounts {
        state = state.with_accounts(Arc::new(admin));
    } else if !local {
        tracing::warn!("supabase.secret_key is not set: invited people get no sign-in account");
    }
    warn_on_local_site_addresses(&config.website.address_template, local);
    let state = state
        .with_insights(insights(&config.insights, config.cost))
        .with_route_counters();
    let state = state
        .with_client_policy(clients)
        .with_throttle(throttle)
        .with_notifier(notifier)
        .with_files(files)
        .with_staff_mfa(config.auth.staff_mfa)
        .with_website(website_links(config.website))
        .with_learn_origin(learn_origin);
    sakalya_http::serve(
        aarogyam_api::router(with_error_reporting(state, local)),
        config.http.bind,
    )
    .await
    .context("the server stopped with an error")
}

/// Verifies at startup that the API login role still has no direct grants on clinic tables.
/// Fails boot on a configuration violation; logs a warning if the database is transiently down.
async fn verify_db_lockdown(db: &Db) -> anyhow::Result<()> {
    match db.verify_lockdown("aarogyam.patients").await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == sakalya_db::DbErrorKind::Configuration => {
            Err(anyhow::Error::new(error)
                .context("database role lockdown check failed for aarogyam.patients"))
        }
        Err(error) => {
            tracing::warn!(
                kind = %error.kind(),
                "could not verify database role lockdown at startup"
            );
            Ok(())
        }
    }
}

/// The learn site's origin, checked: an http(s) origin with no path. Blank means none.
fn learn_origin(raw: Option<String>) -> anyhow::Result<Option<String>> {
    let Some(raw) = raw.filter(|value| !value.trim().is_empty()) else {
        return Ok(None);
    };
    let origin = raw.trim().trim_end_matches('/');
    let host = origin
        .strip_prefix("https://")
        .or_else(|| origin.strip_prefix("http://"))
        .unwrap_or("");
    anyhow::ensure!(
        !host.is_empty() && !host.contains(['/', '?', '#', '@']),
        "hosts.learn_origin must look like https://learn.example.com"
    );
    Ok(Some(origin.to_owned()))
}

/// Where the console's Insights page reads Cloud Run's metrics: Cloud Monitoring on Cloud Run
/// (or as `insights.cloud_monitoring` says), otherwise the answering instance's own numbers.
fn insights(settings: &InsightsSettings, cost: CostPrices) -> Insights {
    let enabled = settings
        .cloud_monitoring
        .unwrap_or_else(CloudMonitoring::on_cloud_run);
    let cloud = if enabled {
        match CloudMonitoring::new(&settings.service, &settings.job) {
            Ok(cloud) => Some(Arc::new(cloud)),
            Err(error) => {
                tracing::warn!(error = %error, "Cloud Monitoring is off");
                None
            }
        }
    } else {
        None
    };
    Insights {
        cloud,
        db_limit_bytes: settings.db_limit_mb.saturating_mul(1024 * 1024),
        cost,
    }
}

/// Deployed servers report 5xx answers and panics to Cloud Error Reporting (docs/deploy.md
/// "Error tracking"); locally they only reach the ordinary log.
fn with_error_reporting(state: AppState, local: bool) -> AppState {
    if local {
        return state;
    }
    let reporting = Arc::new(aarogyam_api::ErrorReporting::stdout(
        "aarogyam-api",
        env!("CARGO_PKG_VERSION"),
    ));
    reporting.install_panic_hook();
    state.with_error_reporting(reporting)
}

/// How sign-in tokens are checked: development tokens only in `dev` mode (local only), Supabase
/// tokens in `supabase` mode, plus development tokens locally when `auth.dev_tokens` is on.
async fn token_check(config: &Config, local: bool) -> anyhow::Result<TokenCheck> {
    let auth = &config.auth;
    let dev = || -> anyhow::Result<DevTokens> {
        anyhow::ensure!(
            local,
            "development tokens (auth.mode = dev or auth.dev_tokens) are allowed only when environment = local"
        );
        let secret = auth
            .dev_secret
            .clone()
            .context("auth.dev_secret is required for development tokens")?;
        Ok(DevTokens::new(&auth.dev_issuer, &auth.audience, secret))
    };
    if auth.mode == AuthMode::Dev {
        return Ok(TokenCheck::Dev(dev()?));
    }
    let issuer = auth.supabase_issuer(&config.supabase).context(
        "auth.issuer or supabase.url (SUPABASE_URL) is required when auth.mode = supabase",
    )?;
    let jwks_url = auth
        .supabase_jwks_url(&config.supabase)
        .context("auth.jwks_url is required when auth.mode = supabase")?;
    let verifier = JwtVerifier::remote(JwtConfig::new(&issuer, &auth.audience, &jwks_url))
        .context("auth.jwks_url is not a valid URL")?;
    if let Err(error) = verifier.prefetch().await {
        // Not fatal: keys are fetched again on the first sign-in.
        tracing::warn!(error = %error, "could not fetch the token signing keys at startup");
    }
    tracing::info!(issuer = %issuer, dev_tokens = auth.dev_tokens, "checking Supabase tokens");
    Ok(if auth.dev_tokens {
        TokenCheck::SupabaseAndDev {
            supabase: verifier,
            dev: dev()?,
        }
    } else {
        TokenCheck::Supabase(verifier)
    })
}

/// Email through Resend when a key is set, otherwise to the log.
fn notifier(config: &Config, local: bool) -> anyhow::Result<Notifier> {
    let links = PortalLinks::new(&config.email.portal_link)
        .context("email.portal_link must look like https://{host}")?;
    let notifier = if let Some(key) = config.email.resend_api_key.clone() {
        Notifier::resend(key, &config.email.from, links)
            .context("could not set up email through Resend")?
    } else {
        if !local {
            tracing::warn!("email.resend_api_key is not set: email goes to the log only");
        }
        Notifier::log(links)
    };
    let notifier = notifier
        .with_daily_budget(config.email.daily_budget)
        .with_campaigns_enabled(config.campaigns.enabled)
        .with_whatsapp(whatsapp(config)?)
        .with_push(push(config)?);
    Ok(match config.email.resend_webhook_secret.clone() {
        Some(secret) => notifier.with_resend_webhook_secret(secret),
        None => notifier,
    })
}

/// Staff push notifications when enabled: APNs with its key, key id, team id and topic, and FCM
/// with its project and service account. A provider with any of its settings missing is skipped
/// (the log says which provider, never a value); one with a key that doesn't parse stops the
/// start.
fn push(config: &Config) -> anyhow::Result<Push> {
    let settings = &config.push;
    if !settings.enabled {
        return Ok(Push::off());
    }
    let apns = if let (Some(key), Some(key_id), Some(team_id), Some(topic)) = (
        &settings.apns_key_p8,
        &settings.apns_key_id,
        &settings.apns_team_id,
        &settings.apns_topic,
    ) {
        let host = if settings.apns_sandbox {
            APNS_SANDBOX_HOST
        } else {
            APNS_HOST
        };
        Some(Apns::new(host, key, key_id, team_id, topic).context("push apns settings")?)
    } else {
        tracing::warn!("push.enabled but the APNs settings are incomplete: iPhones are skipped");
        None
    };
    let fcm = if let (Some(project), Some(account)) =
        (&settings.fcm_project_id, &settings.fcm_service_account_json)
    {
        Some(Fcm::new(FCM_HOST, project, account).context("push fcm settings")?)
    } else {
        tracing::warn!(
            "push.enabled but the FCM settings are incomplete: Android phones are skipped"
        );
        None
    };
    Ok(Push::new(PushSetup { apns, fcm }))
}

/// `WhatsApp` through Meta when enabled (which needs its token and number id); otherwise
/// `WhatsApp` messages are skipped. The webhook's secrets apply either way.
fn whatsapp(config: &Config) -> anyhow::Result<WhatsappSetup> {
    let settings = &config.whatsapp;
    let sender = if settings.enabled {
        let token = settings
            .access_token
            .clone()
            .context("whatsapp.access_token is required when whatsapp.enabled")?;
        let number = settings
            .phone_number_id
            .as_deref()
            .context("whatsapp.phone_number_id is required when whatsapp.enabled")?;
        Some(Meta::new(token, number, &settings.graph_url).context("whatsapp settings")?)
    } else {
        None
    };
    Ok(WhatsappSetup {
        sender,
        app_secret: settings.app_secret.clone(),
        verify_token: settings.verify_token.clone(),
        costs: Costs {
            marketing: settings.cost_marketing_paise.max(0),
            utility: settings.cost_utility_paise.max(0),
            authentication: settings.cost_authentication_paise.max(0),
        },
        daily_budget: settings.daily_budget,
    })
}

fn website_links(website: aarogyam_server::config::WebsiteSettings) -> aarogyam_api::WebsiteLinks {
    aarogyam_api::WebsiteLinks {
        sites_target: website.sites_target,
        address_template: website.address_template,
    }
}

/// A deployed service with the local default address template would queue site addresses
/// nobody can reach.
fn warn_on_local_site_addresses(address_template: &str, local: bool) {
    if !local && address_template.contains("localtest.me") {
        tracing::warn!(
            "website.address_template is a local default: published clinic sites get addresses nobody can reach"
        );
    }
}

/// How portal hosts are made to work, from `edge.*`. The Cloudflare token stays in this
/// process: it is only ever sent to Cloudflare's API.
fn portal_addresses(config: &Config) -> anyhow::Result<PortalAddresses> {
    let edge = &config.edge;
    Ok(match edge.hosts {
        EdgeHosts::Off => PortalAddresses::Off,
        EdgeHosts::Wildcard => PortalAddresses::Wildcard,
        EdgeHosts::WorkersDev => {
            let account = AccountId::parse(edge.cloudflare_account_id.as_deref().context(
                "edge.cloudflare_account_id (CLOUDFLARE_ACCOUNT_ID) is required for workers_dev",
            )?)
            .context("edge.cloudflare_account_id")?;
            let token = edge.cloudflare_api_token.clone().context(
                "edge.cloudflare_api_token (CLOUDFLARE_API_TOKEN) is required for workers_dev",
            )?;
            let subdomain = edge.workers_subdomain.as_deref().context(
                "edge.workers_subdomain (CLOUDFLARE_WORKERS_SUBDOMAIN) is required for workers_dev",
            )?;
            let api = WorkersApi::new(API_BASE, account, token)
                .context("could not set up the Cloudflare API client")?;
            PortalAddresses::WorkersDev(
                WorkersDev::new(
                    api,
                    subdomain,
                    &edge.worker_name_template,
                    &edge.portal_worker,
                )
                .and_then(|workers| {
                    workers.with_site(&edge.site_worker_name_template, &edge.site_worker)
                })
                .context("edge.* settings")?,
            )
        }
    })
}

/// Queues portal addresses again and provisions them once: the backfill.
async fn addresses(config: Config, clinic: Option<&str>) -> anyhow::Result<()> {
    let addresses = portal_addresses(&config)?;
    anyhow::ensure!(
        !matches!(addresses, PortalAddresses::Off),
        "edge.hosts is off: set ARO_EDGE__HOSTS=workers_dev (or wildcard)"
    );
    let slug = clinic
        .map(|text| sakalya_types::Slug::parse(text.trim()))
        .transpose()
        .map_err(|_| anyhow::anyhow!("--clinic is not a valid slug"))?;
    let db = Db::connect_lazy(&config.db.api_config())
        .context("db.url is not a valid Postgres URL or the pool settings are invalid")?;
    let queued =
        aarogyam_dal::edge::requeue(db.pool(), slug.as_ref().map(sakalya_types::Slug::as_str))
            .await
            .context("could not queue the portal addresses")?;
    tracing::info!(
        queued,
        provider = addresses.name(),
        "portal addresses queued"
    );
    let mut total = aarogyam_notify::AddressReport::default();
    // A run claims a batch at a time; keep going until nothing due is left.
    loop {
        let report = addresses
            .provision(&db, time::OffsetDateTime::now_utc())
            .await
            .context("could not provision portal addresses")?;
        total.ready += report.ready;
        total.retrying += report.retrying;
        total.failed += report.failed;
        if report.claimed == 0 {
            break;
        }
    }
    tracing::info!(
        ready = total.ready,
        retrying = total.retrying,
        failed = total.failed,
        "portal addresses provisioned"
    );
    anyhow::ensure!(
        total.retrying == 0 && total.failed == 0,
        "some addresses failed: the console shows why; the outbox job retries the retrying ones"
    );
    Ok(())
}

/// People who deleted their account: deletes their sign-in identity in Supabase Auth. The step
/// lives here, not in aarogyam-notify, because `SupabaseAdmin` is in aarogyam-app. Without
/// Supabase configured the rows stay queued.
async fn delete_account_identities(db: &Db, supabase: Option<&SupabaseAdmin>) {
    let Some(supabase) = supabase else {
        return;
    };
    match aarogyam_app::account::drain_deletions(db, supabase, time::OffsetDateTime::now_utc())
        .await
    {
        Ok(report) if report.claimed > 0 => tracing::info!(
            claimed = report.claimed,
            deleted = report.deleted,
            kept = report.kept,
            retrying = report.retrying,
            "account identities deleted"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not delete account identities"),
    }
}

/// Makes new portal hosts work, reminds staff of unanswered booking requests (then the owners)
/// and labs of work due, then delivers due outbox messages, over the API connection, once or on a fixed interval.
async fn drain(config: Config, every: Option<u64>) -> anyhow::Result<()> {
    let local = config.environment == Environment::Local;
    let notifier = notifier(&config, local)?;
    let addresses = portal_addresses(&config)?;
    if matches!(addresses, PortalAddresses::Off) && !local {
        tracing::warn!("edge.hosts is off: new clinics' portal addresses stay pending");
    }
    let db = Db::connect_lazy(&config.db.api_config())
        .context("db.url is not a valid Postgres URL or the pool settings are invalid")?;
    // Deleted accounts' sign-in identities: without Supabase configured they stay queued.
    let supabase = accounts(&config)?;
    let storage = optional_file_storage(&config, local);
    let interval = every.map(|seconds| std::time::Duration::from_secs(seconds.max(1)));
    loop {
        // Insights first: the active-staff snapshot reads sign-in activity before the run moves on.
        record_insights(&db).await;
        // Addresses next, so the invitation emails sent after link to hosts that work.
        match addresses
            .provision(&db, time::OffsetDateTime::now_utc())
            .await
        {
            Ok(report) if report.claimed > 0 => tracing::info!(
                provider = addresses.name(),
                claimed = report.claimed,
                ready = report.ready,
                retrying = report.retrying,
                failed = report.failed,
                "portal addresses provisioned"
            ),
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "could not provision portal addresses"),
        }
        delete_account_identities(&db, supabase.as_ref()).await;
        remind_bookings(&notifier, &db).await;
        // Lab work due in two days or today: email the lab; flag work overdue.
        match aarogyam_notify::remind_labs(&db, time::OffsetDateTime::now_utc()).await {
            Ok(report) if report.reminded + report.skipped + report.overdue > 0 => tracing::info!(
                reminded = report.reminded,
                skipped = report.skipped,
                overdue = report.overdue,
                "labs reminded"
            ),
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "could not remind labs"),
        }
        // Staff to-dos: standard tasks, what fell due, reminders, escalation, missed tasks.
        match aarogyam_notify::run_staff_ops(&db, time::OffsetDateTime::now_utc()).await {
            Ok(report) if report.any() => tracing::info!(
                due = report.tasks.due,
                reminded = report.tasks.reminded,
                escalated = report.tasks.escalated,
                missed = report.tasks.missed,
                seeded = report.tasks.seeded,
                stock_alerts = report.stock.alerted + report.stock.cleared,
                "staff tasks run"
            ),
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "could not run staff tasks"),
        }
        // QR check-in requests nobody acted on, and handled ones past their week.
        match aarogyam_notify::sweep_self_check_ins(&db, time::OffsetDateTime::now_utc()).await {
            Ok(0) => {}
            Ok(deleted) => tracing::info!(deleted, "self check-in requests swept"),
            Err(error) => tracing::warn!(error = %error, "could not sweep self check-in requests"),
        }
        purge_chat(&db, storage.as_deref()).await;
        // Follow-ups that fell due and patients who have waited: alert staff once each.
        match aarogyam_notify::flag_alerts(&db, time::OffsetDateTime::now_utc()).await {
            Ok(report) if report != aarogyam_notify::FlagReport::default() => {
                tracing::info!(report = ?report, "staff alerts flagged");
            }
            Ok(_) => {}
            Err(error) => tracing::warn!(error = %error, "could not flag staff alerts"),
        }
        record_recurring_expenses(&db).await;
        refresh_review_demo(&db).await;
        push_staff(&notifier, &db).await;
        match notifier.drain(&db, time::OffsetDateTime::now_utc()).await {
            Ok(report) => tracing::info!(
                provider = notifier.email_provider(),
                claimed = report.claimed,
                sent = report.sent,
                retrying = report.retrying,
                failed = report.failed,
                purged = report.purged,
                reminders_queued = report.messages.reminders_queued,
                patient_sent = report.messages.sent,
                patient_skipped = report.messages.skipped,
                patient_rescheduled = report.messages.rescheduled,
                patient_deferred = report.messages.deferred,
                patient_failed = report.messages.failed,
                "outbox drained"
            ),
            Err(error) if interval.is_some() => {
                tracing::warn!(error = %error, "could not drain the outbox; trying again");
            }
            Err(error) => return Err(error).context("could not drain the outbox"),
        }
        let Some(interval) = interval else {
            return Ok(());
        };
        tokio::select! {
            () = tokio::time::sleep(interval) => {}
            _ = tokio::signal::ctrl_c() => return Ok(()),
        }
    }
}

/// The App Store review clinic: top up its patients, queue and appointments for today (India
/// time). Idempotent, so it runs every pass; only the synthetic `review` clinic is touched.
async fn refresh_review_demo(db: &Db) {
    let today = aarogyam_app::clock::clinic_today("Asia/Kolkata", time::OffsetDateTime::now_utc());
    match aarogyam_dal::review_demo::refresh(db.pool(), today).await {
        Ok(Some(done)) if done.any() => tracing::info!(
            org_id = %done.org_id,
            patients = done.patients,
            visits = done.visits,
            tokens = done.tokens,
            appointments = done.appointments,
            "review demo refreshed"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not refresh the review demo"),
    }
}

/// Staff chat past its retention (365 days): the files first, then the messages.
async fn purge_chat(db: &Db, storage: Option<&dyn Storage>) {
    if let Some(storage) = storage {
        purge_chat_files(db, storage).await;
    }
    purge_chat_messages(db).await;
}

/// Staff chat files past their retention: delete their bytes, then their rows, so the messages
/// that carried them can go too.
async fn purge_chat_files(db: &Db, storage: &dyn Storage) {
    match aarogyam_notify::purge_chat_files(db, storage, time::OffsetDateTime::now_utc()).await {
        Ok(0) => {}
        Ok(deleted) => tracing::info!(deleted, "old chat files purged"),
        Err(error) => tracing::warn!(error = %error, "could not purge old chat files"),
    }
}

/// Staff chat messages past their retention (365 days): delete them in every clinic.
async fn purge_chat_messages(db: &Db) {
    match aarogyam_notify::purge_chat_messages(db, time::OffsetDateTime::now_utc()).await {
        Ok(0) => {}
        Ok(deleted) => tracing::info!(deleted, "old chat messages purged"),
        Err(error) => tracing::warn!(error = %error, "could not purge old chat messages"),
    }
}

/// Rent, salaries and other recurring expenses that fell due: record them.
async fn record_recurring_expenses(db: &Db) {
    match aarogyam_app::recurring_expenses::generate(db, time::OffsetDateTime::now_utc()).await {
        Ok(report) if report.rules > 0 => tracing::info!(
            rules = report.rules,
            recorded = report.recorded,
            "recurring expenses recorded"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not record recurring expenses"),
    }
}

/// The console's Insights: a database sample (at most every 5 minutes), yesterday's journey
/// and active staff for up to 20 clinics, and the counters' clean-up (API hours older than 30
/// days folded into days, front-end rows past their retention deleted). Each step logs its
/// failure and the run goes on.
async fn record_insights(db: &Db) {
    if let Err(error) = aarogyam_app::insights::record_db_sample(db).await {
        tracing::warn!(error = %error, "could not take a database sample");
    }
    match aarogyam_app::telemetry::clean_up(db).await {
        Ok(report) if report.folded + report.purged > 0 => tracing::info!(
            folded = report.folded,
            purged = report.purged,
            "insight counters cleaned up"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not clean up insight counters"),
    }
    match aarogyam_app::insights::record_journeys(db).await {
        Ok(report) if report.due > 0 => tracing::info!(
            due = report.due,
            written = report.written,
            failed = report.failed,
            "clinic journeys recorded"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not record clinic journeys"),
    }
}

/// Booking requests nobody has answered: remind staff (and push it), then tell the owners.
async fn remind_bookings(notifier: &Notifier, db: &Db) {
    match aarogyam_notify::remind_with(
        db,
        time::OffsetDateTime::now_utc(),
        OpenHours::DEFAULT,
        notifier.push(),
    )
    .await
    {
        Ok(report) if report.reminded + report.escalated > 0 => tracing::info!(
            open = report.open,
            reminded = report.reminded,
            escalated = report.escalated,
            "booking requests reminded"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not remind booking requests"),
    }
}

/// Every new staff notification, whoever wrote it, and every new chat message pushed to the staff
/// app (a no-op until push keys are configured, but it still marks them pushed).
async fn push_staff(notifier: &Notifier, db: &Db) {
    match notifier
        .push()
        .run(db, time::OffsetDateTime::now_utc())
        .await
    {
        Ok(report) if report.claimed > 0 => tracing::info!(
            claimed = report.claimed,
            too_old = report.too_old,
            sent = report.sent,
            cleared = report.cleared,
            failed = report.failed,
            "staff notifications pushed"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not push staff notifications"),
    }
    match notifier
        .push()
        .run_chat(db, time::OffsetDateTime::now_utc())
        .await
    {
        Ok(report) if report.claimed > 0 => tracing::info!(
            claimed = report.claimed,
            sent = report.sent,
            cleared = report.cleared,
            failed = report.failed,
            "chat messages pushed"
        ),
        Ok(_) => {}
        Err(error) => tracing::warn!(error = %error, "could not push chat messages"),
    }
}

/// Supabase's Admin API when the project URL and secret key are set.
fn accounts(config: &Config) -> anyhow::Result<Option<SupabaseAdmin>> {
    match (&config.supabase.url, &config.supabase.secret_key) {
        (Some(url), Some(key)) => Ok(Some(
            SupabaseAdmin::new(url, key.clone()).context("supabase.url / supabase.secret_key")?,
        )),
        _ => Ok(None),
    }
}

/// Runs an administration command over the owner connection.
async fn admin(config: Config, action: Admin) -> anyhow::Result<()> {
    match action {
        Admin::AddMember {
            clinic,
            email,
            role,
            auth_uid,
            name,
        } => {
            let person = Person::resolve(&config, &email, auth_uid, name).await?;
            let db = owner_db(&config)?;
            let membership_id = aarogyam_dal::console::add_member(
                db.pool(),
                clinic.trim(),
                role.trim(),
                person.auth_uid,
                person.email.as_str(),
                &person.display_name,
            )
            .await
            .context("could not add the member")?
            .context("no clinic with that --clinic slug, or it has no role with that --role key")?;
            tracing::info!(%membership_id, auth_uid = %person.auth_uid, role = role.trim(), "member added");
        }
        Admin::ReviewAccount {
            clinic,
            email,
            name,
        } => {
            let email = Email::parse(&email)
                .map_err(|_| anyhow::anyhow!("--email is not an email address"))?;
            let password =
                review_account::password_from(std::env::var(review_account::PASSWORD_ENV).ok())?;
            review_account::check_clinic(&clinic)?;
            let supabase =
                accounts(&config)?.context("set SUPABASE_URL and SUPABASE_SECRET_KEY")?;
            let db = owner_db(&config)?;
            let summary =
                review_account::enable(&db, &supabase, &clinic, &email, name.as_deref(), &password)
                    .await?;
            tracing::info!("{summary}");
        }
        Admin::ReviewAccountOff { clinic, email } => {
            let email = Email::parse(&email)
                .map_err(|_| anyhow::anyhow!("--email is not an email address"))?;
            review_account::check_clinic(&clinic)?;
            let supabase =
                accounts(&config)?.context("set SUPABASE_URL and SUPABASE_SECRET_KEY")?;
            let db = owner_db(&config)?;
            let summary = review_account::disable(&db, &supabase, &clinic, &email).await?;
            tracing::info!("{summary}");
        }
        Admin::RetentionYears {
            clinic,
            years,
            default,
        } => {
            anyhow::ensure!(years.is_some() != default, "give --years N or --default");
            let years = years
                .map(aarogyam_domain::retention::PatientRetentionYears::new)
                .transpose()
                .map_err(|error| anyhow::anyhow!("--years {error}"))?;
            let db = owner_db(&config)?;
            let id = aarogyam_app::erasure::clinic(&db, clinic.trim())
                .await?
                .context("no clinic with that --clinic slug")?;
            aarogyam_app::erasure::set_patient_years(&db, id, years).await?;
            tracing::info!(
                clinic = clinic.trim(),
                years = years.map_or(0, aarogyam_domain::retention::PatientRetentionYears::get),
                "patient record retention set (0: the default)"
            );
        }
    }
    Ok(())
}

/// Manages platform staff over the owner connection.
async fn platform(config: Config, action: Platform) -> anyhow::Result<()> {
    match action {
        Platform::Grant {
            email,
            role,
            auth_uid,
            name,
        } => {
            let role = PlatformRole::parse(role.trim())
                .context("--role must be owner, support, onboarding or analyst")?;
            let person = Person::resolve(&config, &email, auth_uid, name).await?;
            let db = owner_db(&config)?;
            let user_id = aarogyam_dal::console::grant_platform(
                db.pool(),
                person.auth_uid,
                person.email.as_str(),
                &person.display_name,
                role.as_str(),
            )
            .await?;
            tracing::info!(%user_id, role = role.as_str(), "platform access granted");
        }
        Platform::Revoke { email } => {
            let email = Email::parse(&email)
                .map_err(|_| anyhow::anyhow!("the email is not an email address"))?;
            let db = owner_db(&config)?;
            let user_id = aarogyam_dal::console::revoke_platform(db.pool(), email.as_str()).await?;
            tracing::info!(%user_id, "platform access revoked");
        }
        Platform::List => {
            let db = owner_db(&config)?;
            for staff in aarogyam_dal::console::list_platform(db.pool()).await? {
                tracing::info!(
                    role = staff.role,
                    active = staff.active,
                    email = staff.email.as_deref().unwrap_or("-"),
                    name = staff.display_name,
                    "platform staff"
                );
            }
        }
    }
    Ok(())
}

/// Who an admin command is about.
struct Person {
    auth_uid: uuid::Uuid,
    email: Email,
    display_name: String,
}

impl Person {
    /// Their Supabase account (found or created unless `auth_uid` is given) and display name.
    async fn resolve(
        config: &Config,
        email: &str,
        auth_uid: Option<uuid::Uuid>,
        name: Option<String>,
    ) -> anyhow::Result<Self> {
        let email =
            Email::parse(email).map_err(|_| anyhow::anyhow!("--email is not an email address"))?;
        let auth_uid = match auth_uid {
            Some(id) => id,
            None => accounts(config)?
                .context("set SUPABASE_URL and SUPABASE_SECRET_KEY, or pass --auth-uid")?
                .ensure_user(&email)
                .await
                .context("could not find or create the Supabase sign-in account")?
                .uuid(),
        };
        let display_name = name
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| {
                email
                    .as_str()
                    .split('@')
                    .next()
                    .unwrap_or("staff")
                    .to_owned()
            });
        Ok(Self {
            auth_uid,
            email,
            display_name,
        })
    }
}

/// The retention dry run: one `retention.past` line per class and clinic with records past their
/// period (counts, the oldest date and a few ids, never names), then a total per class.
async fn retention(config: &Config, sample: i32, apply: bool) -> anyhow::Result<()> {
    anyhow::ensure!(
        !apply,
        "retention is a report only: erase patient records with `aarogyam erase` (a dry run unless --apply --clinic <slug>). Nothing was changed."
    );
    let db = owner_db(config)?;
    let now = time::OffsetDateTime::now_utc();
    for class in aarogyam_app::retention::report(&db, now, sample).await? {
        for group in &class.groups {
            let sample: Vec<String> = group.sample.iter().map(ToString::to_string).collect();
            tracing::info!(
                event = "retention.past",
                class = class.class.as_str(),
                clinic = group.org_id.map(|id| id.to_string()).unwrap_or_default(),
                records = group.count,
                oldest = group.oldest.map(|at| at.date().to_string()).unwrap_or_default(),
                sample = %sample.join(","),
                "records past retention"
            );
        }
        tracing::info!(
            event = "retention.class",
            class = class.class.as_str(),
            period = %class.period.describe(),
            cutoff = %class.cutoff.date(),
            records = class.total(),
            "dry run: nothing was deleted"
        );
    }
    Ok(())
}

/// Where patient files' bytes live: local disk, or the private Supabase Storage bucket.
/// The drain's file storage: chat files are purged only with it; messages are purged either way.
fn optional_file_storage(config: &Config, local: bool) -> Option<Arc<dyn Storage>> {
    file_storage(config, local)
        .inspect_err(|_| {
            tracing::warn!("chat files are not purged: file storage is not configured");
        })
        .ok()
}

fn file_storage(config: &Config, local: bool) -> anyhow::Result<Arc<dyn Storage>> {
    Ok(match config.files.backend {
        FileBackend::Local => {
            if !local {
                tracing::warn!(
                    "patient files are on local disk, which is lost when the instance stops"
                );
            }
            Arc::new(LocalDisk::new(config.files.dir.clone()))
        }
        FileBackend::Supabase => {
            let (Some(url), Some(key)) = (&config.supabase.url, &config.supabase.secret_key) else {
                anyhow::bail!(
                    "files.backend = supabase needs supabase.url and supabase.secret_key"
                );
            };
            Arc::new(
                SupabaseStorage::new(url, &config.files.bucket, key.clone())
                    .map_err(|error| anyhow::anyhow!("files.bucket / supabase.*: {error}"))?,
            )
        }
    })
}

/// The schema owner's connection, which admin commands need.
fn owner_db(config: &Config) -> anyhow::Result<Db> {
    let url = config
        .db
        .owner_url
        .clone()
        .context("db.owner_url (ARO_DB__OWNER_URL) is required for admin commands")?;
    Db::connect_lazy(&DbConfig::new(url)).context("db.owner_url is not a valid Postgres URL")
}

/// Applies pending migrations over the owner connection.
async fn migrate(config: Config) -> anyhow::Result<()> {
    let url = config
        .db
        .owner_url
        .context("db.owner_url (ARO_DB__OWNER_URL) is required to migrate")?;
    let db = Db::connect_lazy(&DbConfig::new(url))
        .context("db.owner_url is not a valid Postgres URL")?;
    let applied = aarogyam_dal::migrate(db.pool())
        .await
        .context("could not migrate the database")?;
    // The number is in the message text: scripts/cloud-run-deploy.sh reads it from the job log.
    tracing::info!("database migrated: {applied} applied");
    Ok(())
}
