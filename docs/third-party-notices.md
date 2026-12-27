# Third-party implementation references

M6 subscription authentication and protocol work references these MIT/Apache-2.0 projects. DocReview implements browser-specific, bounded adaptations and does not import their Node runtimes.

- Pi (`earendil-works/pi`, MIT): Provider Registry shape, OpenAI Codex device-code OAuth, xAI device-code OAuth, model metadata, Responses protocol behavior.
- CodexBar (`steipete/CodexBar`): operational notes for Codex/Grok credentials and usage; no browser-cookie import code is used.
- Volcengine Ark CLI (`volcengine/ark-cli`, Apache-2.0): Agent Plan/Coding Plan endpoint and login guidance.
- `pi-provider-volcengine-agent-plan` (`zhcsyncer/pi-extensions`, MIT): Agent Plan dedicated-key behavior and versioned model catalog; this package is unofficial.

The browser adaptations use the user-approved OpenAI `auth.openai.com` constants and xAI `auth.x.ai` RFC 8628 constants recorded by the M6 contract and archived M6 Task Card. They request those origins dynamically and do not add fixed vendor host permissions.

Provider service terms remain controlling. ChatGPT Plus/Codex and SuperGrok connectors are experimental until live user acceptance confirms account eligibility and permitted use. The Agent Plan preset likewise remains unverified until a user-supplied plan-specific key is tested; a normal Ark API key is not represented as compatible.

## Bundled vendor logos (2.1.39)

The SVG marks in `public/provider-icons` (except the project-owned custom icon) come from [LobeHub Icons](https://github.com/lobehub/lobe-icons/tree/master/packages/static-svg/icons), MIT, retrieved 2026-09-30 (`bailian-color` retrieved 2026-12-14). Upstream names: openai, anthropic, google-color, deepseek-color, xai, bailian-color, bytedance-color, kimi-color, zai, minimax-color, openrouter. The ByteDance mark identifies the parent vendor of Ark.

The full copyright/license is shipped as `provider-icons/LICENSE.txt`. Brand marks belong to their respective owners. These are local static assets, with no remote requests or new runtime dependency.

2.1.40 adjusts the Kimi SVG main stroke from white to #172033 for the light card background; its blue accent and geometry are unchanged.

## Bundled runtime libraries (2.1.65)

React and React-DOM 19.2.8 (Meta Platforms, Inc. and affiliates, MIT) are bundled into the extension's sidebar content script and settings page, and into the WPS desktop add-in's task pane. Their copyright and license are shipped as `third-party/react-LICENSE.txt` in the extension package and next to the desktop task pane (audit A-13; source `public/third-party/react-LICENSE.txt`).
