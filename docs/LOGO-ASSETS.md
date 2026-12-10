# Model logos: status (1.5.0 preview, 2026-10-08)

**Every model currently shows the same neutral placeholder** (a grey dashed square) with its full name beside it. No logo file is bundled. This is deliberate: no official file has been supplied and approved yet, and the redesign does not wait for them.

## Rules

- **Accepted files:** official SVGs, or sharp official PNGs with transparent backgrounds. Nothing is redrawn, traced, recoloured or cropped, and nothing is taken from unofficial copies.
- **Name always visible:** the logo is decorative (`alt=""`). The model's name is written beside it everywhere: tiles, the answer list, answer headers, cards, Settings.
- **Unavailable models:** the tile is muted, with a dashed border, and says "Not connected" with the reason. The logo itself is not changed.
- **Size:** the logo is scaled to fit its square slot (22, 28 or 32 px) and never cropped.

## Status by model

The working preview has the three models Round Table connects to today: ChatGPT, Claude and Grok. Gemini and DeepSeek were shown in the layout concepts only. They are not part of this preview, and no provider was added.

| Model | Official source given | Result | Outstanding |
|---|---|---|---|
| ChatGPT | https://openai.com/brand/ | The page lists the OpenAI "Blossom" mark and a logo package, but no ChatGPT-specific logo or app icon. Its asset hosts were blocked by this build environment's network policy (HTTP 403). | (1) Decide whether the OpenAI Blossom stands for the ChatGPT seat. (2) Supply the official dark-background file, unmodified. (3) Permission and terms. OpenAI's page says to use the logo exactly as provided, acknowledge that it belongs to OpenAI, not imply endorsement, and not feature it more prominently than your own name. |
| Claude | none supplied | No official source. Only third-party copies were found; none was used. | The official Claude mark (dark-background version) from Anthropic, plus permission. |
| Grok | https://data.x.ai/logos/SpaceXAI_Grok_Assets.zip | Download blocked here (HTTP 403). | Supply the zip as downloaded. Its dark-background icon variant would be used, per https://x.ai/legal/brand-guidelines. Permission outstanding. |
| Gemini *(not in this preview)* | https://gemini.google/images/spark_4c.png | Download blocked here (HTTP 403). | Only relevant if a Gemini seat is added later. Google generally requires permission. |
| DeepSeek *(not in this preview)* | https://github.com/deepseek-ai/DeepSeek-LLM/blob/main/images/logo.svg | Downloaded (SHA-256 `ac13bdc805820c46bf0faf053aa5d31f72b051794abfe1dd72a682f09de2966b`). It is a horizontal wordmark, not an icon, and cropping is not allowed, so it is not used. | Only relevant if a DeepSeek seat is added later: an official icon-only file, plus permission. |

## Adding an approved file

1. Put the file, unmodified, in `public/logos/` (for example `public/logos/claude.svg`).
2. Add one line to `OFFICIAL_LOGOS` in `src/components/b/ui.tsx`: `claude: '/logos/claude.svg'`.
3. Rebuild. Every slot for that model then shows the file; nothing is loaded from the internet.
4. If the provider's terms require an acknowledgement (OpenAI's do), add it to Settings.
