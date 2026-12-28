# React Bits

Source copied from [React Bits](https://reactbits.dev) (JS + CSS variants, taken 2026-12-29).
MIT + Commons Clause, © 2026 David Haz: see [LICENSE.md](./LICENSE.md). Use inside this app is allowed;
selling or redistributing the components on their own is not.

Keep these files close to the original. Orvyn's look lives in `../motion/` (`LitRow`, `ScrollEdge`, `Working`)
and `../../styles/orvyn-react-bits.css`; pages import those, not these files.

Changes made here:
- All: the `'use client'` line is removed (this is not a server-rendered app).
- `SpotlightCard`, `GradualBlur`: a comment names the browser globals for ESLint.
- `SpotlightCard`: `as` chooses the element; works without `IntersectionObserver`; its base rule is in `:where()`, so the page's own classes win.

To add another: `https://reactbits.dev/r/<Name>-JS-CSS.json` holds its files. Check its dependencies first:
many need `motion`, `gsap`, `three` or `ogl`, which this app does not ship, and some need React 19 (this app is on 18).
