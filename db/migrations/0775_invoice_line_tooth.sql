-- Bill lines remember the tooth and the treatment they charge for, so a treatment spread over
-- several visits can bill each visit's work and the completing visit the balance
-- (GET /visits/{id}/bill-suggestion). Both are optional: free-text and older lines have neither.
--   * tooth: FDI number, 11-48 or 51-85.
--   * treatment_code: the seeded procedure id (`root_canal`, `rct_bmp`) or a clinic term's UUID.
alter table aarogyam.invoice_items
  add column tooth smallint check (tooth between 11 and 85),
  add column treatment_code text check (treatment_code ~ '^[a-z0-9][a-z0-9_-]{0,79}$');
