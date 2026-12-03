// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import DemoSection from "./DemoSection.jsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  host?.remove();
  root = null;
  host = null;
});

describe("DemoSection postMessage security", () => {
  it("ignores untrusted origins and clamps demo iframe height", () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root?.render(<DemoSection />);
    });

    const iframes = host.querySelectorAll("iframe");
    const webIframe = iframes[1];
    expect(webIframe).toBeTruthy();

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: webIframe?.contentWindow ?? null,
          data: { tourHeight: { demo: "web", h: 900 } },
        }),
      );
    });
    expect(webIframe?.style.height).toBe("");

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: webIframe?.contentWindow ?? null,
          data: { tourHeight: { demo: "web", h: 99999 } },
        }),
      );
    });
    expect(webIframe?.style.height).toBe("1600px");

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: webIframe?.contentWindow ?? null,
          data: { tourHeight: { demo: "web", h: 120 } },
        }),
      );
    });
    expect(webIframe?.style.height).toBe("400px");
  });
});
