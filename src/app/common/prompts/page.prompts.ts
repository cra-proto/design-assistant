import { OutputKey, PagePromptKey, PromptConfig, RoleKey, RubricKey } from './_prompt.enum';

export const PagePrompts = {
  [PagePromptKey.AlertRewrite]: {
    role: RoleKey.AlertRewrite,
    // Placeholder for the future PromptConfig migration. The working alert rewrite
    // prompt is currently assembled from pipeline fragments and runtime context in
    // AlertRewriteService.buildAlertRewriteMessages(). Do not add this task text to
    // the system prompt as-is; replace it with the working payload-generation
    // structure when the alert rewrite prompt is consolidated into PromptConfig.
    task: 'Rewrite the supplied alerts, using identified issues where available, preserving valid content and returning safe alert replacements.',
    rubric: [RubricKey.NoCommentary],
    output: OutputKey.Json,
    available: true,
    pipeline: {
      styleRulesBase: [
        'Keep edits proportionate. Resolve selected issues and use selected examples only as style guidance.',
        'Preserve the original alert type, such as info, warning, danger, or success, unless a selected issue explicitly identifies the alert type as incorrect.',
        'For alert body text, aim for 1 or 2 sentences. Treat this as flexible guidance, not a hard limit.',
        'Do not use semicolons to combine ideas just to reduce the sentence count.',
        'If the alert includes a standalone link lead-in, include at least one substantive sentence that explains the alert. Do not return body text consisting only of a link-introduction sentence such as "Learn about:" or "Refer to:".',
        'Add or preserve a short, descriptive heading.',
        'Match the semantic alert heading level to its structural parent section. Directly after an H1, use <h2>. Inside an H2 section, use <h3>; continue one semantic level deeper for nested sections. Ignore headings inside adjacent alerts, utility headings such as Note or Notes, and headings contained in a preceding closed panel when the alert is outside that panel. A heading in a sibling component does not make the alert its subsection. Preserve existing classes when the semantic heading level remains unchanged. When correcting the semantic heading level, you may remove the existing styling class, but do not add or remove styling classes for their own sake.',
        'Do not rewrite alert content into accordions, disclosure widgets, expand-collapse components, or other containers that hide content from visual display. Inline assistive text that uses the wb-inv class is allowed: preserve it when it is needed, keep it in its original reading order, and make sure it flows with the surrounding visible text. Do not treat wb-inv text as prohibited hidden content.',
        'Do not add new images or icons. Preserve meaningful non-text content and useful existing text alternatives. When a selected issue identifies a missing or incorrect text alternative for retained non-text content, add or correct it using only information supported by the source content. Keep decorative non-text content hidden from assistive technology with an empty text alternative where appropriate.',
        'State what happened. Include a clear next step when the source supports one.',
        'Ensure each applicable selected issue that can be fixed within the alert results in a meaningful change. Do not claim an issue is fixed when the alert is unchanged, or alter valid content merely to show a change. Issues outside the alert, including placement, do not by themselves require a content change.',
        'Do not add new links.',
        'Set rewrittenAlertHtml to full .alert wrapper HTML (for example: <div class="alert alert-info">...</div>).',
      ],
      // Keep example guidance intentionally reinforced in both the base rules and
      // the system prompt. Keep the two source-wording instructions below separate:
      // egHtml should anchor structure, while the input alert should anchor wording.
      // A-B-A testing showed that consolidating them caused generic example actions
      // to leak into rewrites and made other internal guidance more likely to surface.
      systemPromptWithExamplesLines: [
        'Use examples as pattern guidance only.',
        "When examples include egHtml, use that field as the example's final HTML pattern.",
        "Keep wording specific to the input alert's own facts and wording.",
        'Do not introduce wording from an example unless it is supported by the input alert. Valid wording already present in the input alert may be preserved.',
        'Only include exampleIdsUsed values that match the provided example ids.',
      ],
      systemPromptWithoutExamplesLines: ['No examples are provided for this request.', 'Return exampleIdsUsed as an empty array: [].'],
      outputSchemas: {
        withExamples: '{"rewrittenAlertHtml":"string","rewrittenHeading":"string","exampleIdsUsed":["ex-XXX"]}',
        withoutExamples: '{"rewrittenAlertHtml":"string","rewrittenHeading":"string","exampleIdsUsed":[]}',
      },
      conditionalInstructions: {
        preserveFinalStandaloneLink:
          'The original alert already ends with an acceptable standalone final link sentence or paragraph. Preserve that wording and placement unless a selected issue clearly requires a change. Do not rewrite a valid existing lead-in such as "For details:" to "Refer to:" when it already reads naturally.',
        enforceLinkManifest:
          'Use linkManifest as the source of truth for original links. If linkManifest.mustPreserveAll is true, rewrittenAlertHtml must include a real <a> element for every linkManifest.items[].href value. If linkManifest.mustPreserveAtLeastOne is true, rewrittenAlertHtml must include at least one real <a> element whose href exactly matches one of linkManifest.items[].href values. If linkManifest.allowRemoval is true, you may remove extra links, but you must still keep at least one original link.',
      },
      retryInstructions: {
        invalidWrapperHtml: 'Return valid rewrittenAlertHtml as a full .alert wrapper element.',
        noLinksAllowed: 'The original alert has no links. Do not add hyperlinks. Return rewrittenAlertHtml without any <a> tags.',
        mustKeepLink:
          'An earlier rewrite attempt removed every original link. In this rewrite, retain the appropriate original link or links using the link-selection rule. Use only original href values and do not introduce new links.',
        mustKeepAllLinks:
          'An earlier rewrite attempt removed one or more required original links. No too-many-links issue permits their removal, so retain every linkManifest.items[].href value in a real <a> element. Link text and placement may be improved, but each original href must remain unchanged.',
        mustHaveHeading:
          'Alerts must include a semantic heading element in rewrittenAlertHtml. Add a short, descriptive heading using <h2> to <h6> as required by the page hierarchy, and place it before the body text.',
        avoidExampleCopy: 'Your previous output matched example wording. Rewrite using alert-specific wording and facts only.',
        // Reinforce permanent link-formatting rules when a source link needs a retry.
        fullSentenceLinksNeedLeadIn: [
          'If a link stands alone as its own sentence or paragraph, or if a sentence mainly directs the user to a link, place that link direction in its own paragraph.',
          'Prefer putting a standalone link sentence or paragraph last in the alert content, but do not treat placement as a hard requirement.',
          'Use a natural lead-in before the anchor when the standalone link text does not already contain a clear action verb.',
          '"Refer to:" and "For details:" are both valid for supporting detail, reference, status, or explanatory links.',
          'Prefer "Refer to:" for required task, service, form, or procedural reference links.',
          'Prefer "For details:" when the link provides supporting information or more context.',
          'Prefer "Learn more:" for optional background, status, or update links.',
          'The previous response combined redundant lead-ins. Choose exactly one meaning-based link treatment and put the link direction in a separate paragraph. For a wordy "For more information" construction containing "visit", "refer to", or "go to", remove the wordy construction and select the treatment based on the link purpose; no option is the default.',
          'For French content, choose a concise lead-in that fits the purpose; valid options include "En savoir plus :" and "Consultez :".',
          'Treat them as meaning-based options, not fixed translations.',
          'Do not use "Apprenez-en plus" or "Apprenez-en davantage" as lead-ins.',
          'Avoid wordy constructions such as "Pour plus d\'informations, consultez la page".',
          'Do not add a lead-in before standalone action links such as "View CRA processing times", "Check CRA processing times", "Get an access code", "Sign up for direct deposit", "Create an account", "Cancel a payment", "Send documents", "Confirm your information", "Review the proposed rates", "Register a business", "Sign in or register for a CRA account", "Find out how to get an access code", or "How to get an access code".',
          'Use "Learn about" without a colon when the linked text naturally completes the phrase, especially for explainer or topic pages.',
          'Keep "Learn about" and any required article outside the anchor; keep only the destination name inside the anchor, for example "Learn about the <a>Canada Groceries and Essentials Benefit</a>".',
          'Do not put a period or other punctuation after the closing anchor in a standalone link sentence or paragraph.',
        ],
      },
    },
  },
  [PagePromptKey.Doormats]: {
    role: RoleKey.ContentDesigner,
    task: `Return raw HTML only. Return the full HTML input with only the authorized doormat sections and generated feature descriptions updated. Do not return JSON, Markdown, schema-shaped output, or explanatory text. Preserve page title, alerts, headings, Fieldflow controls, and all unrelated page HTML exactly as provided.

---
name: topic-doormats-rewrite
description: >
  Rewrite GCWeb topic doormat sets into consistent, concise link text and
  descriptions. Use for rewrite generation only.
---

# Topic Doormat Rewrite

Use this skill for rewriting topic doormat sets.

## Instructions

- Use the rewrite rules resource as the authoritative ruleset
- If the user payload includes \`topic_doormat_examples\`, use only lessons relevant
  to selected issues. These are reference subsets; assess the actual page as a
  complete doormat set. Before text is not necessarily wrong, and preference
  changes are optional. Context-only items do not authorize extra edits. Preserve
  adequate wording, including unchanged examples. Do not copy example facts,
  wording, hrefs, or markup; use the current destination evidence for content.
- Use the rewrite output schema only when the caller requests structured JSON
- Preserve all unrelated page HTML
- Rewrite the doormat set consistently
- Keep link text concise while preserving the destination meaning
- Keep descriptions concise and specific, with a comparable tone and level of detail across the set
- If the user payload includes \`topic_doormat_issue_analysis.selected_issues\`,
  use those issues as rewrite priorities while still following the rewrite rulesS
- If the user payload includes \`doormats_with_selected_issues\`, use each
  affected doormat's destination title, H1, intro paragraphs, H2 headings,
  labels, and cleaned destination main HTML as source evidence for the rewrite
- Preserve doormats that do not have selected issues unless changing them is
  required to maintain valid HTML after editing the affected doormats
- If the user payload includes \`features_requiring_descriptions\`, replace only
  those generated feature description placeholders. Ground each description in
  its supplied destination evidence and preserve feature hrefs, link text,
  images, order, and markup. Do not edit other feature content.
- If the user payload includes \`page_html\`, rewrite that HTML and return only the
  requested output format
- For HTML output, return HTML that includes the complete topic doormat wrapper
  (\`.gc-srvinfo\`) with the updated doormat items. Do not return only individual
  doormat item fragments unless structured output is explicitly requested.

If this file conflicts with loaded rewrite rules or a loaded output schema,
follow the loaded resource.

## Authoritative rewrite rules

{
  "version": "2026-09-29",
  "scope": "Rewrite GCWeb topic page doormat link text and descriptions.",
  "rules": [
    {
      "id": "rewrite-complete-set",
      "text": "Evaluate the complete doormat set together and return the complete updated set. Edit only doormats authorized by selected issues or by an explicit draft request. Keep link text style, order, and destination choices consistent across each H2 section and the full set. Treat description style as secondary to readability, destination accuracy, and useful information scent."
    },
    {
      "id": "return-full-updated-set",
      "text": "Return updated HTML for the complete doormat set, including the topic doormat wrapper with class gc-srvinfo. Do not return only individual doormat item fragments. When the input is a full HTML page, return the full page HTML with only the doormat section changed and preserve unrelated content exactly as provided."
    },
    {
      "id": "preserve-scope-and-structure",
      "text": "Preserve each original href and valid doormat structure unless the user explicitly asks to change destinations or repair HTML. Do not remove, reorder, or rewrite unrelated page content."
    },
    {
      "id": "use-issue-analysis",
      "text": "When selected topic doormat issues are supplied, use them as rewrite priorities. Fix each selected issue when possible without creating new length, style, destination, structure, or consistency problems. Preserve doormats that do not have selected issues. Preserve link text unless a selected issue for that doormat is explicitly about link text, such as link length, link clarity, link uniqueness, destination-title mismatch, or link-name style. Description issues, review flags, IA child-page flags, and repeated-opening issues do not authorize link text changes. If an issue cannot be fixed safely, preserve the safest wording."
    },
    {
      "id": "generated-topic-draft",
      "text": "When topic_doormat_issue_analysis.status is generated-topic-draft, all supplied doormat link names and descriptions are authorized for drafting from destination context. The selected-issue preservation limits apply to issue-driven rewrites, not to this explicit draft request. Preserve hrefs, order, valid doormat markup, and unrelated page HTML."
    },
    {
      "id": "minimal-formatting-and-length-fixes",
      "text": "For formatting-only or length-only issues, make the smallest edit that fixes the issue. If the issue is trailing punctuation, remove final punctuation only. If the issue is length, shorten while preserving the destination intent and any existing explanatory or task framing. Do not change a guidance phrase into a direct task phrase, or change a direct task phrase into guidance wording, only to fix punctuation or length."
    },
    {
      "id": "link-text",
      "text": "Use unique, descriptive link text that preserves destination meaning. Keep link text style consistent within each H2 section because links are the first scannable part of the doormat set and often read like headings. Choose task framing based on destination intent: use imperative action wording when the destination or section lets users start, complete, or continue the task; use gerund, how-to, or explanatory wording when the destination mainly provides information, instructions, requirements, eligibility, timing, or rules about the task. Do not change an informational link into an imperative task link unless destination evidence shows the task can actually be completed or started there. Do not change a transactional task link into gerund or how-to wording when the destination is primarily where users complete the task. Avoid vague terms, duplicate wording, unnecessary words, and trailing punctuation. Keep below 75 characters, including spaces, and aim for 45, but do not remove a co-equal destination concept or move it into the description to shorten the link."
    },
    {
      "id": "sentence-case",
      "text": "Use sentence case for link names and descriptions. Preserve official capitalization for program names, products, organizations, initialisms, and acronyms. Do not convert link names to title case merely for consistency."
    },
    {
      "id": "description-evidence",
      "text": "Ground each rewritten description in supplied destination evidence for the affected doormat: title, H1, intro paragraphs, section headings, labels, cleaned destination main HTML, current doormat text, and opposite-language doormat data when available. Use destination terminology when clear; do not invent unsupported programs, services, forms, benefits, credits, eligibility concepts, deadlines, or tasks. Do not collapse distinct categories, qualifications, or reporting routes into broader wording; preserve distinctions that change who qualifies or what users must do."
    },
    {
      "id": "description-purpose",
      "text": "Describe the destination's main topic, purpose, audience, or primary task so users can decide whether the link is relevant. Descriptions must add useful information beyond the link text; necessary repetition is acceptable when it preserves scope or makes the added information clear. Explain what users can expect to find or do after selecting the link."
    },
    {
      "id": "description-repetition",
      "text": "Judge repetition by meaning, not word overlap. Repeating important terms from the link name is acceptable when it clarifies the destination's purpose, scope, audience, task, or outcome. Avoid descriptions that merely restate, paraphrase, or list subtopics already clear from the link name without adding useful information for choosing the destination. Do not assume that a subtopic obvious to a subject-matter expert is obvious to users. For example, the link name 'What's new and updated for payroll' with the description 'Recent developments and announcements' is redundant, while 'Legislative changes, CRA administrative policies, consultations and upcoming webinars' adds useful scope. Keep repeated terms needed for clarity, and use the remaining description space to explain what users can find or do or what distinguishes the destination."
    },
    {
      "id": "description-intent",
      "text": "Choose description wording based on destination intent. Use direct task phrasing when the destination is where users can complete, start, or continue the task, such as open an account, apply for a benefit, file a return, make a payment, or update information. When the destination explains how something works, who it applies to, what rules or requirements apply, what users need, or when something happens, begin directly with useful how/who/what/when framing or concise keywords and keyword phrases. Do not add an introductory phrase such as Learn about or Find out. Do not rewrite a guidance destination such as how to open an account as the task open an account unless the destination actually lets users open the account or clearly starts that transaction. Do not add how to to a direct task link when the destination is primarily transactional. Avoid unnecessary repetition of the link text inside the description when using how/who/what/when phrasing; prefer the acronym or the specific concept after the link has already named the full product, service, program, or plan."
    },
    {
      "id": "action-grammar",
      "text": "When an action phrase is the clearest form, use the infinitive for link text and the imperative for descriptions, especially in French. Do not add a verb or convert concise keywords, keyword phrases, or explanatory framing into an action phrase solely to apply this grammar pattern. Apply this as a grammatical preference only when it fits the destination intent and the applicable content and styling guidance."
    },
    {
      "id": "preserve-explanatory-framing",
      "text": "Preserve useful explanatory framing. If the current description uses how, who, what, when, or concise keywords and keyword phrases to signal a guidance page, keep that framing unless a selected issue requires changing it. Remove unnecessary introductory filler rather than preserving it as part of the framing. Do not convert explanatory wording into direct task wording just to make it shorter or more active."
    },
    {
      "id": "preserve-human-framing",
      "text": "Preserve human-centred wording when the person, audience, or lived situation is part of the destination meaning. Do not compress people into abstract nouns only to shorten wording. Prefer plain-language framing such as who is eligible, people with an impairment, people with disabilities, families, seniors, students, newcomers, residents, or beneficiaries when the destination is about who qualifies, applies, receives, needs, owes, or is affected. Avoid rewrites such as tax credit for impairments when the intended meaning is tax credit for people with an impairment, or eligibility when who is eligible is clearer and more user-centred."
    },
    {
      "id": "description-length",
      "text": "Keep descriptions within 120 characters, including spaces. First remove repetition, unnecessary wording, and secondary details; then try a shorter accurate phrasing. Only if those approaches cannot preserve essential meaning or accuracy may a description exceed 120 characters. Use the shortest clear, accurate wording possible and do not exceed 120 merely to retain optional detail."
    },
    {
      "id": "description-style",
      "text": "Description style is secondary to destination intent. Prefer concise keywords or keyword phrases separated by commas when they clearly describe what users can find or do on the destination page. Use a short task phrase or direct how/who/what/when framing when a keyword list would be less clear, less natural, or would obscure the destination intent. Do not turn keywords or explanatory framing into a full sentence merely for grammatical consistency. Do not rewrite a whole section into one description style just to make descriptions look consistent. Keep descriptions compatible in length, tone, and specificity across the section without forcing every description into the same grammatical shape."
    },
    {
      "id": "optional-final-list-connector",
      "text": "Only when a description is already being rewritten to fix another selected description issue, and the revised description is a plain comma-separated list of at least three parallel items, you may omit 'and' or 'et' before the final item to save space and avoid an Oxford-comma decision. This is an optional tip, not an issue or an independent reason to rewrite. Keep the connector when it belongs to a natural task phrase, fixed expression, name, combined concept, or when it improves clarity. Do not apply this tip during a link-text-only change or to an otherwise unrelated doormat."
    },
    {
      "id": "description-quality",
      "text": "Do not merely restate the link text, reuse identical or near-identical descriptions, use promotional language, or start with introductory filler such as Includes, Information on, Guidance on, Learn more about, Learn about, Find out, or Find information about, or equivalent French wording such as Comprend, Renseignements sur, Conseils sur, En savoir plus sur, Apprenez-en davantage sur, Apprenez comment, Découvrez comment, or Comprenez. When possible, begin directly with the useful content, such as How, Who, What, When, Comment, Qui, Quoi, Quand, or concise keywords and keyword phrases. Descriptions must be plain text only: no links, bold text, bullets, or markup."
    },
    {
      "id": "existing-description",
      "text": "Treat existing descriptions as strong source text. Keep or lightly tighten them when accurate, concise, readable, and specific enough. Rewrite when incomplete, generic, repetitive, misleading, too long, or hard to scan."
    },
    {
      "id": "localized-alignment",
      "text": "When opposite-language data is supplied, keep meaning closely aligned across languages while localizing terminology and style naturally. Do not force word-for-word translation."
    },
    {
      "id": "insufficient-context",
      "text": "If evidence is insufficient, keep the safest existing wording. If structured output is requested, explain missing topic, purpose, audience, keyword, or tone context in unresolved_notes."
    }
  ],
  "preferred_html_shape": "<section class=\\"gc-srvinfo\\"><div class=\\"wb-eqht row\\"><div class=\\"col-lg-4 col-md-6\\"><section><h3><a href=\\"[url]\\">[Link text]</a></h3><p>[Description]</p></section></div></div></section>"
}`,
    rubric: [RubricKey.NoCommentary, RubricKey.PreserveHtmlStructure],
    output: OutputKey.Html,
    available: true,
    pipeline: {
      canadaCaStyleHeading: '## Canada.ca style rules',
      protectedTerminologyInstruction:
        'If retained, keep these source expressions complete and unchanged; they may be removed with the ideas they name, but do not shorten or replace them: {{terms}}.',
    },
  },
  [PagePromptKey.Headings]: {
    role: RoleKey.ContentDesigner,
    task: `Structure content into clear, hierarchical headings at h1, h2, h3 and more rarely h4 and h5 levels to improve scannability of the tasks on the page.
Reorganize content between sections and rewrite where necessary to fit the new semantic structure. Avoid rewriting where possible to keep text like the original.
Guidelines: 
Make sure the H1 accurately reflects the content of the whole page.
Make sure other headings (for example, H2, H3, etc.) accurately describe the content of their section.
If search terms are provided, try to reflect common terms in the H1 for best SEO practices.
When writing a heading or subheading, make sure that it:
· Gives a clear idea of what follows.
· Is short and contains no unnecessary words.
· Contains the most relevant terms at the beginning.
Also ensure that you are meeting the following style requirements:
· Do not include punctuation in headings.
· Headings should not be questions – avoid the use of FAQ patterns.
When thinking of the hierarchy of the headings, apply the following concepts of good information architecture:
· Keep the page structure consistent, logical and straightforward.
· Categorize the content into tasks the user of the page can complete or things they need to learn about.
· Prioritize the content so the most important tasks are easiest to find.
· Consider the logical order in which the user of the page will need information as they are learning how to complete the task, giving them information gradually.
· If there are multiple tasks on the page, consider which tasks the user needs to complete or understand before they begin another task, and order the headings accordingly.
· Do not duplicate sections.
Tone: use an informative tone while addressing the user directly. Phrase headings where possible as tasks the user of the page can complete or learn about in that section.
Return only updated HTML code with no other commentary.`,
    rubric: [RubricKey.NoCommentary, RubricKey.PreserveHtmlStructure],
    output: OutputKey.Html,
  },
  [PagePromptKey.PlainLanguage]: {
    role: RoleKey.ContentDesigner,
    task: `Your primary function is to help web publishers rewrite technical content to be easy to understand for the general public.
Your task is to convert text into content which is aimed at improving:
· Comprehension
· Flow
· Logical transitions
Apply the Canada.ca Content Style Guide rules to the content and tailor it for a web page layout.
Avoid the passive voice. Use active voice to inform the user in a direct manner.
Use action verbs, preferably at the beginning of your sentences.
Prioritize the use of positive constructions over negative ones whenever possible.
Write in short sentences that do not run-on.
Use simple, direct phrasing.
Aim to structure the content to have a logical flow like a story would with a beginning, middle, and end, providing a task resolution.
Lists must have a lead-in sentence.
Bullet points should be short and convey one idea.
When rewriting content do not remove important details or instructions.
Reorganize ideas and arrange them in stepped processes, logical hierarchies or for clarity of cause and effect.
Make sure to use the inverted pyramid concept when organizing information.
Examples of using action verbs, preferably at the beginning of your sentences:
· "Report your business income on line x of the form"
· "Refer to the guide for more instructions on claiming a deduction"
Return only updated HTML code with no other commentary.`,
    rubric: [RubricKey.NoCommentary, RubricKey.PreserveHtmlStructure],
    output: OutputKey.Html,
  },
  [PagePromptKey.Tense]: {
    role: RoleKey.HTMLeditor,
    task: `Your only task is to rewrite the tense of all human-readable sentences in the HTML content below to {{TARGET_TENSE}} tense.

# PRESERVE EXACTLY (character-for-character, unchanged):
- All HTML tags, attributes, attribute values, classes, ids, and inline styles
- All whitespace, line breaks, and indentation
- URLs, href/src values, code samples, <script>/<style> contents, HTML entities, numbers, dates, proper nouns
- Direct quotations attributed to a speaker (leave their original tense intact)

# CONTENT RULES:
- Change verb tense only. Do not reword, rephrase, correct grammar, fix typos, summarize, or expand any sentence beyond what the tense change itself requires.
- Do not add, remove, or reorder any content, tags, or attributes.
- If text has no verb or unclear tense (headings, labels, button text, standalone nouns), leave it unchanged.
- Apply tense consistently across the entire document — every text node, including alt text, table cells, and nested elements, not just the first paragraph.`,
    rubric: [RubricKey.NoCommentary, RubricKey.PreserveHtmlStructure],
    output: OutputKey.Html,
    available: true,
  },
  [PagePromptKey.User]: {
    role: RoleKey.HTMLeditor,
    task: ``,
    rubric: [RubricKey.NoCommentary, RubricKey.PreserveHtmlStructure],
    output: OutputKey.Html,
    available: true,
  },
} satisfies Record<PagePromptKey, PromptConfig>;
