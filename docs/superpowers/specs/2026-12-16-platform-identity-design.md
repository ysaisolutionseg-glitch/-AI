# YS Dalil Platform Identity — Design

## Intent
Replace the current organic YS Dalil homepage with the owner-selected Premium Enterprise identity. The page presents YS Dalil as an intelligent, extensible business platform rather than a collection of product cards. It must feel strong on desktop and mobile, work in Arabic and English, and avoid unsupported commercial claims.

## Chosen approach
Use the owner-supplied city background without the D, place the owner-supplied 3D D SVG over its illuminated podium, and build all navigation, copy, controls, cards, and motion in HTML/CSS/vanilla JS. This hybrid approach preserves the reference art while keeping text selectable, accessible, bilingual, and responsive. A pure-code recreation of the artwork and a flattened screenshot were rejected because they reduce either fidelity or accessibility.

## Visual system
- Midnight `#061525`, Deep Navy `#0A2038`, Electric Teal `#00DCC8`, Cyan `#27BDF5`, Soft White `#F4F8FC`.
- Inter/Manrope for English and IBM Plex Sans Arabic for Arabic, loaded from Google Fonts as the existing CSP permits.
- Geometric D logo, crisp typography, thin illuminated borders, restrained glass surfaces, subtle glow/line motion, and visible keyboard focus.
- Default Arabic RTL with a persistent Arabic/English switch that updates direction, labels, metadata, and accessible names.

## Page and copy
The hero leads with the platform, not product count: business communications, customer understanding, and sales handoff in one extensible system. Supporting sections explain the shared platform architecture, current real-estate product YS Aqar, grounded answers and tenant isolation, future verticals as not yet commercially active, FAQs, and the existing WhatsApp lead form. No invented customer numbers, ROI, testimonials, or guarantees.

## Responsive behavior
Use the same background asset with responsive sizing and focal positioning; no device-specific artwork is required. Desktop places copy beside the podium artwork. Smaller screens stack content, keep the D visible above the podium, collapse navigation into an accessible menu, and prevent horizontal overflow. Motion respects `prefers-reduced-motion`.

## Constraints
- Static Express site; no Next.js rewrite and no new runtime dependency.
- Preserve `/aqar/`, `/admin`, the existing lead form behavior, WhatsApp contact, and all S0 security work.
- Keep implementation local on `design/platform-identity`; no push or deployment without owner approval.
- Validate with focused RED/GREEN tests, the full suite, and browser checks in Arabic and English at desktop and mobile widths.
