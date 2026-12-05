import { afterEach, describe, expect, it } from "vitest";
import { blockAppContextMenu, isDesktopAppRelease } from "./contextMenu";

function rightClick(target: Element): boolean {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("blockAppContextMenu", () => {
  let dispose: (() => void) | undefined;

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
  });

  it("hides the WebView menu on ordinary app content", () => {
    document.body.innerHTML = `<div id="card"><span>Note title</span></div>`;
    dispose = blockAppContextMenu(document);
    expect(rightClick(document.querySelector("span")!)).toBe(true);
  });

  it.each([
    ["input", `<input id="t" />`],
    ["textarea", `<textarea id="t"></textarea>`],
    ["contenteditable editor", `<div contenteditable="true"><p id="t">text</p></div>`],
  ])("keeps the menu in a %s so cut, copy and paste still work", (_, html) => {
    document.body.innerHTML = html;
    dispose = blockAppContextMenu(document);
    expect(rightClick(document.getElementById("t")!)).toBe(false);
  });

  it("keeps the menu when text is selected so it can be copied", () => {
    document.body.innerHTML = `<p id="t">copy me</p>`;
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("t")!);
    window.getSelection()!.addRange(range);
    dispose = blockAppContextMenu(document);
    expect(rightClick(document.getElementById("t")!)).toBe(false);
  });

  it("leaves menus the app already handles alone", () => {
    document.body.innerHTML = `<div id="t"></div>`;
    document.getElementById("t")!.addEventListener("contextmenu", (e) => e.preventDefault());
    dispose = blockAppContextMenu(document);
    expect(rightClick(document.getElementById("t")!)).toBe(true);
  });

  it("stops blocking once disposed", () => {
    document.body.innerHTML = `<div id="t"></div>`;
    blockAppContextMenu(document)();
    expect(rightClick(document.getElementById("t")!)).toBe(false);
  });
});

describe("isDesktopAppRelease", () => {
  const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";

  it("is true only for a production build running in the desktop app", () => {
    expect(isDesktopAppRelease({ production: true, inTauri: true, userAgent: linux })).toBe(true);
  });

  it.each([
    ["a dev build", { production: false, inTauri: true, userAgent: linux }],
    ["the browser", { production: true, inTauri: false, userAgent: linux }],
    ["Android", { production: true, inTauri: true, userAgent: android }],
    ["iOS", { production: true, inTauri: true, userAgent: iphone }],
  ])("is false for %s", (_, env) => {
    expect(isDesktopAppRelease(env)).toBe(false);
  });
});
