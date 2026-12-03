# Research and design evidence

Verified December 2, 2026. Engineering references and architectural decisions are
in [assessment.md](assessment.md). Public screens were inspected using REA's
`capture_browser_scenario`, launching an owned Chrome profile; no signed-in
competitor data, private endpoints, or CAPTCHA bypass was used.

| Product | Verified observation | Adaptation | REA evidence |
|---|---|---|---|
| [Gemini](https://gemini.google.com/) | Signed-out page: compact new-chat/sidebar navigation, centered welcome, wide composer and icon controls. | Quiet initial screen, one conversation column, compact history, arrow/stop controls and actual candidate-derived choices. | `ev_87a1566bfdff6281633501595409af486675bfa89fcf28e11dcdff4be3db3b70` |
| [MyFitnessPal](https://www.myfitnesspal.com/) | Public homepage and marketing images show the diary and personalized coach. This was not a signed-in diary inspection. | Four nutrient totals beside the meal, explicit logging confirmation, daily remaining targets. | `ev_fc83b2c559534f3029c6a9a3bc73a44f64aba4297f33e2add35c4fdec9b8fc15` |
| [ChatGPT](https://chatgpt.com/) | Cloudflare verification screen prevented product inspection. | No UI findings attributed to this capture. | `ev_0be60a15e8a164b740bae59129da2e5ecefd6a234356c38f5db8faa095073d3f` |
| [Claude](https://claude.ai/) | Cloudflare verification screen prevented product inspection. | No UI findings attributed to this capture. | `ev_674788e463158d38d073ab301b4d774ac0dc3454119158bb93226b5d6c31688f` |

The proposed use of structured state, SQL filtering, source-confidence ranking,
and bounded additive construction describes this application. It is not a claim
about a competitor's private engineering architecture.

## Dietary evidence and supported construction

- [The Halal Shack F26–S27 chart](https://images.elevate-dxp.com/adobe/assets/urn%3Aaaid%3Aaem%3Ae0acb7c7-6f6c-411e-96c1-e1b6caaa7cf3/original/as/THS_Allergen%26NutritionChart_F26-S27.pdf)
  marks Falafel Pita vegetarian and lists milk, sesame and wheat. It is not vegan.
- [UVA's Blenz listing](https://virginia.mydininghub.com/en/location/blenz-bowls)
  links the restaurant's nutrition resource.
- [Blenz nutrition](https://cdn.shopify.com/s/files/1/0258/5064/2498/files/Nutrition_Facts.pdf?v=1784862267)
  marks specific fruit bases and toppings GF & V. The overlay records only those
  classifications, not blanket compatibility based on product names.
- [Blenz's menu image](https://cdn.shopify.com/s/files/1/0258/5064/2498/files/instagrambowl_1024x1024.jpg?v=1722539477)
  specifies five toppings. Supported builds use one source base, five different
  supported toppings, and zero or one listed protein add-in. Other configurations
  require additional sourced rules; this does not assert the restaurant forbids them.

The spreadsheet's serving assumptions remain unverified even when a separate
restaurant source supports a dietary classification. No imported product is
certified meal-exchange eligible. Missing allergen evidence fails closed.
