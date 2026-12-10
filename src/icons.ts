// Nucleo Glass icons (free set, used under the Nucleo license, not MIT: see
// design-system/project/assets/IconsGlass/README.md), inlined so CSS can tint them.
//
// Each icon is layered glass: a solid back shape, a frosted front and a light edge, drawn with
// gradients that read CSS custom properties (--nc-gradient-1-color-1/2 for the back,
// --nc-gradient-2-color-1/2 for the glass, --nc-light for the edge). app.css sets them per theme
// and per place (clay where something is locked or ready).
const files = import.meta.glob("../design-system/project/assets/IconsGlass/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const byFile = new Map(
  Object.entries(files).map(([path, svg]) => [
    path.split("/").pop()!.replace(/\.svg$/, ""),
    svg.replace(/^<!--[\s\S]*?-->\s*/, ""), // the licence notice stays in the file, not the page
  ]),
);

/** What the app asks for, and the Glass icon that draws it. */
const GLASS = {
  "square-lock-02": "Lock",
  "square-unlock-02": "Key",
  keyboard: "Keyboard",
  laptop: "Laptop",
  usb: "Connect",
  bluetooth: "Signal",
  "shield-check": "CircleCheck",
  "shield-alert": "TriangleWarning",
  "alert-02": "TriangleWarning",
  "circle-arrow-reload-01": "Refresh",
  "cancel-01": "DeleteX",
  "tick-02": "CircleCheck",
  sparkles: "Sparkle",
  "brush-cleaning": "Feather", // the brand mark: a feather duster, for cleaning
  "moon-02": "EyeClosed", // "Cover the screen"
  "login-03": "Bolt", // "Open at login"
} as const;

export type IconName = keyof typeof GLASS;

let uses = 0;

/** Inline SVG markup for an icon, hidden from screen readers (labels carry the meaning). Each
 *  call gets its own gradient, mask and filter ids, so copies on one page don't share them. */
export function icon(name: IconName): string {
  const svg = byFile.get(GLASS[name]);
  if (!svg) throw new Error(`Missing icon ${name} (${GLASS[name]})`);
  const uid = `hb${(uses++).toString(36)}-`;
  return svg
    .replaceAll("__UID__", uid)
    .replace("<svg ", '<svg class="hb-glass" aria-hidden="true" focusable="false" ');
}

/** Inline SVG helpers for the Suds & Sparkle theme switch (styled via tokens only). */
export function themeLightSceneSvg(): string {
  return `<svg class="hb-theme-svg" viewBox="0 0 70 34" aria-hidden="true" focusable="false">
    <circle class="scene__arc scene__arc--1" cx="17" cy="17" r="18" />
    <circle class="scene__arc scene__arc--2" cx="17" cy="17" r="26" />
    <circle class="scene__arc scene__arc--3" cx="17" cy="17" r="35" />
    <g class="scene__cloud scene__cloud--1">
      <circle cx="48" cy="24" r="6" />
      <circle cx="55" cy="21" r="7.5" />
      <circle cx="62" cy="25" r="5.5" />
    </g>
    <g class="scene__cloud scene__cloud--2">
      <circle cx="38" cy="29" r="5" />
      <circle cx="44" cy="27" r="6" />
      <circle cx="51" cy="30" r="5" />
    </g>
    <g class="scene__cloud scene__cloud--3">
      <circle cx="54" cy="11" r="3.2" />
      <circle cx="58.5" cy="10" r="4" />
      <circle cx="63" cy="11.5" r="3" />
    </g>
  </svg>`;
}

export function themeDarkSceneSvg(): string {
  return `<svg class="hb-theme-svg" viewBox="0 0 70 34" aria-hidden="true" focusable="false">
    <circle class="scene__dark-arc scene__dark-arc--1" cx="53" cy="17" r="24" />
    <circle class="scene__dark-arc scene__dark-arc--2" cx="53" cy="17" r="35" />
    <g class="scene__speck scene__speck--1">
      <path class="scene__speck-core" d="M13 6.5 L14.1 9.4 L17 10.5 L14.1 11.6 L13 14.5 L11.9 11.6 L9 10.5 L11.9 9.4 Z" />
    </g>
    <g class="scene__speck scene__speck--2">
      <circle class="scene__speck-core" cx="23" cy="8" r="1.15" />
    </g>
    <g class="scene__speck scene__speck--3">
      <path class="scene__speck-core" d="M29 14.5 L29.8 16.7 L32 17.5 L29.8 18.3 L29 20.5 L28.2 18.3 L26 17.5 L28.2 16.7 Z" />
    </g>
    <g class="scene__speck scene__speck--4">
      <circle class="scene__speck-core" cx="11" cy="21.5" r="1.05" />
    </g>
    <g class="scene__speck scene__speck--5">
      <circle class="scene__speck-core" cx="19.5" cy="24.5" r="1.35" />
    </g>
    <g class="scene__speck scene__speck--6">
      <circle class="scene__speck-core" cx="33.5" cy="9.5" r="0.95" />
    </g>
    <g class="scene__speck scene__speck--7">
      <circle class="scene__speck-core" cx="29.5" cy="26.5" r="1.05" />
    </g>
  </svg>`;
}

export function themeSunFaceSvg(): string {
  return `<svg class="hb-theme-face-svg" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <circle class="sun__core" cx="14" cy="14" r="5" />
    <g class="sun__rays">
      <line x1="14" y1="4.5" x2="14" y2="6.8" />
      <line x1="14" y1="21.2" x2="14" y2="23.5" />
      <line x1="4.5" y1="14" x2="6.8" y2="14" />
      <line x1="21.2" y1="14" x2="23.5" y2="14" />
      <line x1="7.3" y1="7.3" x2="8.9" y2="8.9" />
      <line x1="19.1" y1="19.1" x2="20.7" y2="20.7" />
      <line x1="20.7" y1="7.3" x2="19.1" y2="8.9" />
      <line x1="8.9" y1="19.1" x2="7.3" y2="20.7" />
    </g>
  </svg>`;
}

export function themeMoonFaceSvg(): string {
  return `<svg class="hb-theme-face-svg" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
    <circle class="moon__pore" cx="10.5" cy="10.5" r="2.6" />
    <circle class="moon__pore" cx="17.8" cy="15.4" r="3.1" />
    <circle class="moon__pore" cx="11.2" cy="18.6" r="1.7" />
  </svg>`;
}
