# Hive Code design system

Hive Code is a Drone Hive Studios product, so every screen is built from the studio's own
logo and colours. The tokens live in `frontend/app/globals.css` (`@theme`), and the brand
components in `frontend/components/brand.tsx`.

## Logo

- The emblem and the full "DRONEHIVE STUDIOS" logo in `frontend/public/brand/` were cut
  straight from the supplied logo files. The backgrounds were removed, and nothing was redrawn,
  reshaped or recoloured beyond black and ivory versions.
- `Logo` is the Hive Code product lockup: the official emblem, then **HIVE CODE** with a small
  "Drone Hive Studios" line under it.
- `DroneHiveLogo` is the full studio logo, used in the studio band on the landing page and on
  the sign-in page.
- The favicon and app icons are the white emblem on ink (`favicon-64.png`,
  `apple-touch-icon.png`, `icon-512.png`).
- `og-banner.jpg` is the supplied studio banner, used as the social preview image.

## Colour

| Token | Value | Use |
|---|---|---|
| `bg` / `bg2` | #0b0b0a / #111110 | Page and panel backgrounds |
| `card` / `card2` | #161614 / #1e1d1a | Surfaces, hover and selected states |
| `line` / `line2` | #2a2925 / #3a3832 | Borders |
| `editor` | #0f0f0e | Editor, terminal and code blocks |
| `accent` | #d38e0b | Honey gold from the brand banner: primary buttons, focus, active state |
| `accent2` | #e9b44c | Light honey: links and highlights |
| `ivory` | #f7f6f2 | The logo's paper colour (studio band) |
| `onaccent` | #111111 | The logo's ink colour: text on gold |
| `ink` / `mute` / `faint` | #f2f0e9 / #9a968b / #6c695f | Text |
| `ok` / `warn` / `bad` | #5bb381 / #e0823d / #e5564c | Status only |

Gold is the only accent. Status colours appear only for status.

## Type

- Faces: Geist Sans for the interface and Geist Mono for code. Both are self-hosted through the
  `geist` package, so the browser never fetches a font from a third-party service.
- Page titles: 26–28px, semibold, tight tracking.
- Section labels: 11–13px uppercase with wide tracking, echoing "S T U D I O S" in the logo.
- Body text: 13–15px.

## Hexagons

- The honeycomb pattern (`.hex-bg`, `.hex-bg-gold`, `.hex-bg-light`) is pointy-top like the
  emblem. It is used faintly, behind heroes, empty states and the sign-in panel.
- `HexIcon` puts an icon inside a hexagon cell. `.hex` clips any element to a hexagon, which is
  used for avatars, list markers and the status-bar mark.

## Components

- Buttons: `.btn-primary` (gold), `.btn-secondary`, `.btn-ghost`, `.btn-danger`. Sizes are
  `.btn-sm`, default and `.btn-lg`.
- Inputs: `.input`.
- Surfaces: `.card`, `.card-raised`, `.card-hover`.
- Small elements: `.chip`, `.chip-accent`, `.kbd`, `.eyebrow`, `.menu` and `.menu-item`, and
  tooltips through the `data-tip` attribute.
- Loading and feedback: `.skeleton`, `.progress-bar`, `Modal`, toasts (`useDialogs().toast`),
  `EmptyState`, `NoticeBox`, `ErrorBox`.

## Motion

- Enter, pop and overlay animations take 140–320 ms with an ease-out curve.
- Pages fade up on navigation, lists stagger, and modals, menus and the command palette pop in.
- Drawers slide; hover states change in 150 ms.
- `prefers-reduced-motion` turns all of it off.
- No glow effects; the page background uses no blur.
