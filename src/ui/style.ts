// The look of the parts wherever they stand: text, buttons, lists, cards, hints. layout.ts adds the places and the
// material of the controls.

export const STYLE = /* css */ `
/* Of the page only the custom properties get in. */
.ui {
  all: initial;
  --text: var(--mv-font-size, 12px);
  --fg: var(--mv-color-fg, #1f2328);
  --bg: var(--mv-color-bg, #fff);
  --fg-2: #57606a;
  --line: rgba(0, 0, 0, .14);
  caret-color: var(--mv-color-accent, #0056f1);
  --accent: var(--mv-color-accent, #0056f1);
  --on-accent: #fff;
  --radius: var(--mv-radius, 6px);
  --over: rgba(128, 128, 128, .16);
  --shadow: 0 0 0 1px rgba(0, 0, 0, .1), 0 4px 16px rgba(0, 0, 0, .2);
  --tip: #24292f;
  --row: 32px;
  position: absolute;
  inset: var(--top) var(--right) var(--bottom) var(--left);
  box-sizing: border-box;
  isolation: isolate;
  pointer-events: none;
  color: var(--fg);
  font: 400 var(--text)/1.34 var(--mv-font, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif);
  font-variant-numeric: tabular-nums;
  -webkit-font-smoothing: antialiased;
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.ui[data-theme="dark"] {
  color-scheme: dark;
  --fg: var(--mv-color-fg, #f0f2f5);
  --bg: var(--mv-color-bg, #1c1f24);
  --fg-2: #a9b1ba;
  --line: rgba(255, 255, 255, .18);
  --shadow: 0 0 0 1px rgba(255, 255, 255, .12), 0 4px 16px rgba(0, 0, 0, .4);
  --tip: #f0f2f5;
}
.ui[data-touch] { --text: var(--mv-font-size, 13px); --row: 44px; }
[hidden] { display: none !important; }
slot, .s, .pop, .msg, .start, .scrim { pointer-events: auto; }
p, dl, dd, h2, button, input { margin: 0; font: inherit; }

/* Icons */
.ic { flex: none; width: var(--icon); height: var(--icon); fill: none; stroke: currentColor; stroke-width: 1.75px; stroke-linecap: round; stroke-linejoin: round; }
path { vector-effect: non-scaling-stroke; }
.dots { stroke-width: 2.75px; }
.clock { --icon: 14px; stroke-width: 1.5px; }
.needle { width: calc(var(--icon) + 6px); height: calc(var(--icon) + 6px); fill: currentColor; stroke: none; will-change: transform; }
.needle path:first-child { fill: #ff6b70; }
.hd > .ic { width: calc(var(--icon) + 4px); height: calc(var(--icon) + 4px); }
[aria-pressed="true"] > .ic, .item > .hd { fill: currentColor; stroke: none; }
[dir="rtl"] .prev .ic, [dir="rtl"] .next .ic { transform: scaleX(-1); }

/* Buttons: .c is a square, .item a row of a list, .b has words on it. */
button { -webkit-appearance: none; appearance: none; position: relative; padding: 0; border: 0; color: inherit; background: none; cursor: pointer; touch-action: manipulation; }
.c { display: grid; flex: none; place-items: center; width: var(--size); height: var(--size); border-radius: var(--radius); }
.c .ic + .t { display: none; }
[aria-disabled="true"] { cursor: default; }
[aria-disabled="true"]:not(.compass) .ic { opacity: .36; }
.c[aria-expanded="true"], button:active { background-image: linear-gradient(var(--over), var(--over)); }
@media (hover: hover) {
  .c:not([aria-disabled="true"]):hover, button.item:hover { background-image: linear-gradient(var(--over), var(--over)); }
  a:hover, .dates:hover { text-decoration: underline; }
}
.ui :focus-visible { outline: 2px solid var(--mv-color-focus, var(--accent)); outline-offset: -2px; }

/* Capitals in the middle, whatever room a font has over and under them. */
@supports (text-box: trim-both cap alphabetic) {
  .t, .credits span, .line, .note { text-box: trim-both cap alphabetic; padding-block: .33em; }
  .ui > .line, .ui > .note { padding-block: calc(.33em + 6px); }
}

/* The card */
/* The dot before the first word of a line is outside. */
.credits { overflow-x: clip; margin-inline: -4px; padding-inline: 4px; }
.credits div { display: flex; flex-wrap: wrap; row-gap: 8px; margin-inline-start: -13px; }
.credits span { position: relative; padding-inline-start: 13px; }
.credits span::before { content: ""; position: absolute; top: .62em; inset-inline-start: 5px; width: 3px; height: 3px; border-radius: 50%; background: var(--fg-2); }
/* Its padding only makes it easier to hit. As a block of its own it would lose its first line where it takes two. */
a { padding: 5px 0; color: inherit; text-decoration: none; }
.dates { display: flex; align-items: center; gap: 5px; min-height: 24px; margin: 0 0 -5px -1px; color: var(--fg-2); text-align: start; }
.dates[aria-expanded="true"] { color: inherit; }
[data-touch] .dates::before { content: ""; position: absolute; inset: 0 -12px -20px; }

/* The slider */
input { accent-color: #fff; color-scheme: dark; flex: 0 1 auto; width: 200px; min-width: 60px; height: 24px; cursor: pointer; }
.count { white-space: nowrap; direction: ltr; }

/* Lists and cards */
.pop, .msg, .dialog, .note { box-sizing: border-box; border-radius: calc(var(--radius) + 4px); background: var(--bg); box-shadow: var(--shadow); font-size: calc(var(--text) + 1px); }
.pop { --size: var(--row); --icon: 18px; position: absolute; z-index: 3; overflow: auto; min-width: 152px; max-width: calc(100% - 16px); padding: 4px; }
.item { display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: 100%; min-height: var(--row); padding-inline: 8px 4px; border-radius: var(--radius); text-align: start; }
.item > .t { flex: 1; padding-block: 4px; margin-inline-end: 8px; }
.item > .ic { color: var(--fg-2); }
/* Left is left, and 1 comes before 2, in every language. */
.of { display: flex; flex-wrap: wrap; justify-content: flex-end; direction: ltr; }
.of :is(.speed, .quality) { width: auto; height: auto; min-width: var(--size); min-height: var(--size); padding: 0 8px; font-weight: 500; }
.of [aria-pressed="true"]::before { content: ""; position: absolute; inset: 3px; border: 1.5px solid var(--accent); border-radius: calc(var(--radius) - 1px); }
[aria-current] { font-weight: 600; }
.item:not([aria-current]) > .check { visibility: hidden; }
.switch { box-sizing: border-box; width: 28px; height: 16px; margin-inline-end: 8px; padding: 2.5px; border: 1.5px solid var(--fg-2); border-radius: 8px; }
.switch::before { content: ""; display: block; width: 8px; height: 8px; border-radius: 50%; background: var(--fg-2); }
[aria-checked="true"] > .switch { padding-inline-start: 14.5px; border-color: var(--accent); background: var(--accent); }
[aria-checked="true"] > .switch::before { background: var(--bg); }

.msg, .start { position: absolute; inset: 0; width: max-content; height: max-content; margin: auto; }
.msg { z-index: 2; display: grid; gap: 12px; max-width: min(320px, calc(100% - 32px)); padding: 16px; text-align: center; font-weight: 500; }
.buttons { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.b { display: flex; align-items: center; gap: 8px; min-height: var(--row); padding: 4px 14px; border-radius: var(--radius); font-weight: 500; box-shadow: inset 0 0 0 1px var(--line); }
.first { color: var(--on-accent); background-color: var(--mv-color-accent, #0056f1); }
.first:focus-visible { outline-color: var(--on-accent); outline-offset: -4px; }
.start { min-height: 44px; font-size: calc(var(--text) + 2px); box-shadow: 0 1px 6px rgba(0, 0, 0, .3); }
/* What covers the picture does so under a notch as well. */
[data-empty]::before, .scrim::before { content: ""; position: absolute; z-index: -1; inset: var(--out); background: #e7e9ec; }
[data-empty][data-theme="dark"]::before { background: #131518; }

/* Marking. All that is drawn over the picture is gone meanwhile. */
[data-mark] > .row, [data-mark] > .line, [data-mark] [role="region"] > :not([role="none"]), [data-mark] [role="none"] > :not([role]) { visibility: hidden !important; }
[data-mark] [role="region"] { cursor: crosshair !important; }
.marks { position: absolute; z-index: -1; inset: var(--out); overflow: clip; }
.mark, .patch { position: absolute; box-sizing: border-box; border-radius: 3px; }
/* Light with dark edges, to be seen on any picture. The corners reach outwards: something has to be left of a small box to move it. Left is left there in every language. */
.mark { --size: 28px; --icon: 16px; --grip: 24px; --reach: calc(6px - var(--grip)); border: 2px solid #fff; box-shadow: 0 0 0 1px #0009, inset 0 0 0 1px #0009; direction: ltr; pointer-events: auto; cursor: move; touch-action: none; }
[data-touch] .mark { --size: 36px; --grip: 44px; }
.ui .mark:focus-visible { outline-offset: 2px; }
.mark::before { content: ""; position: absolute; inset: min(0px, 50% - 12px); }
.mark[aria-current] { z-index: 1; }
.mark:not([aria-current]) > * { display: none; }
.away { opacity: 0; pointer-events: none; }
.mark > * { position: absolute; }
.mark > i { display: grid; place-items: end; box-sizing: border-box; width: var(--grip); height: var(--grip); padding: 2px; inset: var(--reach) auto auto var(--reach); cursor: nwse-resize; }
.mark > i::before { content: ""; width: 10px; height: 10px; border-radius: 2px; background: #fff; box-shadow: 0 0 0 1px #0009; }
.mark > :nth-child(2) { inset: var(--reach) var(--reach) auto auto; place-items: end start; cursor: nesw-resize; }
.mark > :nth-child(3) { inset: auto auto var(--reach) var(--reach); place-items: start end; cursor: nesw-resize; }
.mark > :nth-child(4) { inset: auto var(--reach) var(--reach) auto; place-items: start; }
.remove { left: calc(50% - var(--size) / 2); }
[data-touch] .remove::before { content: ""; position: absolute; inset: -4px; }
.patch { background: #8a8d91; }
.advice, .bar { position: absolute; inset: var(--inset) var(--inset) auto; display: flex; align-items: center; gap: 8px; box-sizing: border-box; width: fit-content; margin-inline: auto; font-size: calc(var(--text) + 1px); }
/* Whatever is too large for the frame, it can be closed. */
.advice { z-index: 1; }
[data-size="small"] .advice { margin-inline-end: 0; }
.advice .t { padding-block: 6px; padding-inline-start: 14px; }
.bar { flex-wrap: wrap; gap: 6px; white-space: nowrap; justify-content: center; inset-block: auto var(--inset); padding: 6px; }
.bar .g { border-radius: var(--radius); box-shadow: inset 0 0 0 1px var(--line); }
.bar .b { padding-inline: 10px; }
[data-size="small"] .bar .b { padding-inline: 5px; }
.bar .kind { box-shadow: none; }
.kind[aria-pressed="true"] { background: var(--fg); color: var(--mv-color-bg, #202124); }
.bar [aria-disabled="true"] { opacity: .5; }

/* Hints */
.note { align-self: center; max-width: 100%; margin-top: var(--gap); padding: 6px 12px; text-align: center; }
.tip { position: absolute; z-index: 5; display: flex; gap: 8px; width: max-content; max-width: calc(100% - 8px); box-sizing: border-box; padding: 4px 8px; border-radius: 4px; background: var(--tip); color: var(--bg); }
.tip kbd { opacity: .75; }
kbd { font: inherit; }
.load { position: absolute; inset: var(--out); bottom: auto; height: 3px; overflow: hidden; background: rgba(0, 0, 0, .3); }
.load::before { content: ""; display: block; width: 40%; height: 100%; background: var(--accent); animation: pass 1.2s infinite linear; }

/* The keys */
.scrim { position: absolute; inset: 0; z-index: 4; display: grid; grid-template: 100% / 100%; place-items: center; padding: var(--inset); }
.ui .scrim::before { background: var(--mv-color-scrim, rgba(0, 0, 0, .5)); }
.dialog { overflow: auto; width: 380px; max-width: 100%; max-height: 100%; padding: 4px 20px 16px; }
.dialog div { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 6px 0; border-top: 1px solid var(--line); }
.dialog .title { position: sticky; top: -4px; padding: 0; border: 0; background: var(--bg); }
.dialog .c { margin-inline-end: -12px; }
h2 { font-weight: 600; }
dd { color: var(--fg-2); text-align: end; }

.pop, .note { animation: appear .14s cubic-bezier(.2, .7, .3, 1); }
@keyframes appear { from { opacity: 0; transform: translateY(-4px); } }
@keyframes pass { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
[data-calm] *, [data-calm] ::before { animation: none; }
[data-calm] .load::before { width: 100%; }

@media (prefers-contrast: more) {
  .ui[data-theme] { --fg-2: currentColor; --line: currentColor; }
}
@media (forced-colors: active) {
  .s, .pop, .msg, .dialog, .note, .tip, .b, .c[aria-expanded="true"] { border: 1px solid; }
  .needle, .switch, .load { forced-color-adjust: none; color: CanvasText; --accent: Highlight; --fg-2: CanvasText; }
  .needle path:first-child { fill: Highlight; }
  .mark, .kind[aria-pressed="true"] { forced-color-adjust: none; }
  .kind[aria-pressed="true"] { background: Highlight; color: HighlightText; }
}
`;
