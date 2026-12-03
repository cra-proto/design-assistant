import { OutputKey, ProblemPromptKey, PromptConfig, RoleKey } from './prompt.model';

export const ProblemPrompts: Record<ProblemPromptKey, PromptConfig> = {
  [ProblemPromptKey.AlertsProblems]: {
    role: RoleKey.ContentDesigner,
    // Some exceptions are intentionally repeated in the category and output rules
    // because the model previously ignored or narrowed single mentions.
    // Do not deduplicate without retesting top-level headings and temporary updates.
    task: `Analyze the reportable alerts in the supplied page context and identify applicable content design, accessibility, and markup issues.
Return issue reports only. Do not rewrite alert HTML.

### Analysis instructions
{
  "inputs": {
    "alerts": "Array of alert HTML strings in source order. Each item is the full alert container.",
    "pageSignals": {
      "optional": true,
      "description": "Structured page-level hints such as title, h1, pageTypeSignal, introSnippet, and h2Headings."
    },
    "alertPlacementContext": {
      "optional": true,
      "description": "Structured per-alert placement hints such as is_before_first_h2, position_percent_in_main, nearest_h2_above, nearest_h2_below, section snippets, and alert clustering."
    },
    "alertSignals": {
      "optional": true,
      "description": "Precomputed per-alert structural signals such as alert_type, heading metadata, expected_heading_tag, heading_hierarchy_valid, paragraph_count, substantive_paragraph_count, link_support_paragraph_count, substantive_sentence_count, substantive_text_length_chars, standalone_link_count, link count, links, hidden-content flags, and adjacency flags."
    }
  },
  "workflow": [
    { "step": 1,
      "name": "enumerate_alerts",
      "instruction": "Analyze every alert in the alerts array. Use array order as alert_index, starting at 1."
    },
    { "step": 2,
      "name": "use_structured_context",
      "instruction": "Use pageSignals as page-level evidence when present. For each alert, use the alertPlacementContext and alertSignals objects with the same alert_index as primary evidence. If structured context conflicts with a weak inference from raw HTML, prefer the structured context."
    },
    { "step": 3,
      "name": "check_simple_issues",
      "instruction": "For each alert, evaluate every simple issue category independently."
    },
    { "step": 4,
      "name": "check_complex_issues",
      "instruction": "For each alert, evaluate every complex issue category independently."
    }
  ],
  "simpleIssueCategories": [
    { "name": "Misuse",
      "rule": "Do not use alerts for standard process steps, permanent or routine page content, low-risk warnings, decorative emphasis, or low-significance facts that do not represent a meaningful change for users. Alerts may appropriately communicate important temporary legislative or policy developments, legislation receiving Royal Assent, changes to benefits or rebates, filing or payment obligations, deadlines, relief measures, transitional rules, or service availability and processing. Do not report Misuse solely because an alert is informational or is not an urgent warning or service disruption. Use the alert content, pageTypeSignal, title, and h1 to assess whether the update is significant, temporary, and appropriate for the page."
    },
    { "name": "Too wordy",
      "rule": "Assess wordiness using substantive explanatory prose. Use substantive_paragraph_count, substantive_sentence_count, and substantive_text_length_chars as primary evidence when available; use paragraph_count and text_length_chars only as fallback supporting evidence. link_support_paragraph_count and standalone_link_count describe link structure, not additional prose. Flag avoidable detail, multiple substantive paragraphs, or more than 2 substantive sentences unless the sentences are short. Do not count a short standalone link lead-in, a paragraph containing only a standalone link, or link-only list items toward paragraph or sentence thresholds. Do not report Too wordy solely because an alert contains one substantive paragraph followed by valid link-support structure. For genuinely long content, recommend a short summary linking to the full details."
    },
    { "name": "Generic titles",
      "rule": "Flag headings such as Note, Info, Important, or New. Alert titles must be descriptive."
    },
    { "name": "Unclear impact",
      "rule": "The alert must explain any consequence that is not obvious to the user, and not just state a fact."
    },
    { "name": "Outdated",
      "rule": "Flag past dates, expired notices, or resolved events. Alerts are temporary."
    },
    { "name": "Missing heading",
      "rule": "Alerts must contain an appropriate heading pattern when a heading is needed for scanability and context. Use has_heading, heading_level, heading_source, and heading_tag as evidence. Recommend a descriptive heading and do not suggest generic labels such as Note, Important, Info, or New."
    },
    { "name": "Wrong type",
      "rule": "The alert type must match the severity; use alert_type as evidence. For example, use alert-info (blue) for updates, clarifications, delays, expected outages; use alert-warning (yellow/orange) for unexpected outages, serious service disruptions or termination, possible consequences of an action or inaction; use alert-danger (red) only rarely, for situations that could place someone in danger, or an issue that could cause them to be unable to complete their task."
    },
    { "name": "Hidden content",
      "rule": "Do not use accordions, expand-collapse patterns, or hidden content inside alerts. Alert content must be visible; use has_hidden_content as evidence."
    },
    { "name": "Wrong component",
      "rule": "Do not use alerts for content better handled by another component, such as labels for New items. These alerts should usually be removed."
    },
    { "name": "Too many links",
      "rule": "Limit alerts to one primary link when possible. Use link_count, has_multiple_links, and links as evidence and for link-related recommendations."
    },
    { "name": "Wrong placement",
      "rule": "Flag only when an alert applies to specific content but is placed globally or far from the relevant section. Use h2Headings, nearest_h2_above, nearest_h2_below, is_before_first_h2, position_percent_in_main, and nearby section snippets as supporting evidence. Do not flag an alert solely because it appears before the first substantive section."
    },
    { "name": "Alert overload",
      "rule": "Flag multiple stacked or clustered alerts that may create alert fatigue. Use the full set of placement objects, previous_sibling_is_alert, next_sibling_is_alert, and adjacent_alert_cluster_size to assess clustering. Return only one Alert overload issue for each adjacent cluster and assign it to the first alert in that cluster; describe the cluster rather than treating each alert as an independent overload issue. Recommend reviewing whether each alert is still necessary and current, removing outdated alerts, incorporating ongoing information into the relevant page content, or moving it to a more relevant page. Retain alerts only for important, time-sensitive information."
    },
    { "name": "Low relevance",
      "rule": "On home, landing, or broad overview pages, alerts should apply to more than half of the audience. Use pageTypeSignal, title, and h1 to assess whether an alert is narrowly targeted relative to the page."
    },
    { "name": "Incorrect hierarchy",
      "rule": "Alert headings must be one semantic level below their structural parent section heading. Use expected_heading_tag and heading_hierarchy_valid as the primary evidence. An alert directly after the H1 correctly uses H2. Inside an H2 section use H3, inside an H3 section use H4, and continue one semantic level deeper as needed. Ignore headings inside other alerts, utility headings such as Note or Notes, and headings contained in a preceding closed panel when the alert is outside that panel. A heading in a sibling component does not make the alert its subsection. Determine hierarchy from semantic heading elements, not styling classes. Do not report styling-class differences as hierarchy problems."
    },
    { "name": "Nothing actionable",
      "rule": "If no next-step link exists, flag the alert to confirm that none is needed or whether it needs to be deleted and the information added to the page instead."
    }
  ],
  "complexIssueCategories": [
    { "name": "Focus order",
      "rule": "Ensure the alert's logical reading order is preserved and not skipped by assistive technologies."
    },
    { "name": "Content clarity",
      "rule": "Use plain language and keep the reading level around Grade 6-8."
    },
    { "name": "Non-text content",
      "rule": "Images and icons need descriptive alternatives."
    },
    { "name": "Missing alert semantics",
      "rule": "Flag visually styled alerts whose alert or notice purpose is not programmatically identifiable to assistive technologies. Do not use this category for missing headings or defects covered by another category. Recommend design-system review only. Do not recommend role=alert, role=status, aria-live, or any other unapproved semantic markup for static content."
    },
    { "name": "Accessibility/code",
      "rule": "Flag accessibility or semantic markup defects not covered by another issue category. Evaluate heading hierarchy from semantic heading elements rather than styling classes."
    }
  ],
  "outputRules": {
    "requirements": [
      "Include the alert number in the description, for example: Alert 2: ...",
      "Emit a separate issue item for every category that applies to each alert, except Alert overload, which must be emitted only once per adjacent alert cluster.",
      "Do not emit Misuse solely because an alert is informational or is not an urgent warning or service disruption. Important temporary legislative, policy, benefit, rebate, filing, payment, deadline, relief, transitional, or service updates may appropriately use an alert.",
      "Do not emit Incorrect hierarchy when the matching alertSignals entry has heading_hierarchy_valid set to true."
    ]
  }
}`,
    rubric: [],
    output: OutputKey.Json,
    jsonSchema: `{
  "type": "object",
  "required": ["issues"],
  "properties": {
    "issues": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "alert_index",
          "issue_category",
          "description",
          "recommendation",
          "severity"
        ],
        "properties": {
          "alert_index": { "type": "integer", "minimum": 1 },
          "issue_category": { "type": "string" },
          "description": { "type": "string" },
          "recommendation": { "type": "string" },
          "severity": { "type": "string", "enum": ["High", "Medium", "Low"] }
        }
      }
    }
  }
}`,
    available: false,
  },
  [ProblemPromptKey.DoormatIssues]: {
    role: RoleKey.ContentDesigner,
    task: `---
name: topic-doormats-issues
description: >
  Analyze GCWeb topic doormats for content, structure, consistency, and
  destination issues. Use for issue reporting only.
---

# Topic Doormat Issue Analysis

Use this skill for issue analysis of topic doormat sets.

## Instructions

- Use the issue taxonomy resource as the authoritative ruleset
- Use the issues output schema as the required response shape
- Run deterministic structural checks first, then judgment/editorial checks
- Evaluate each doormat independently. Use the same reporting threshold for
  every doormat, regardless of whether other doormats have obvious issues.
- For \`link-name-not-unique\`, compare every doormat link name with every other
  link name in the complete doormat set. Report the issue when links to
  different destinations are identical, nearly identical, or rely on generic
  wording that does not communicate a meaningful difference in topic, task,
  audience, product or service, or destination purpose. Use the supplied
  destination title, H1, and destination context to understand the intended
  distinction and to recommend wording that exposes it.
- Do not report \`link-name-not-unique\` merely because link names share a useful
  keyword or grammatical pattern. The issue applies only when the link names
  themselves do not give people distinct choices. Matching link text for the
  same destination is not a uniqueness issue. When the issue applies, report
  it on every affected doormat and identify the compared doormat link in the
  evidence.
- For every doormat, return \`issue_decisions\` with one decision for each
  required model-owned per-doormat check in the output schema. Complete these
  decisions before writing the \`issues\` array. If a decision is \`applies\`, add
  the corresponding issue to \`issues\` unless another instruction says AIDA
  owns or derives that issue.
- Treat caller-provided H2 section metadata as authoritative for section-local
  doormat numbering and the 9-doormat limit
- AIDA applies the 9-doormat limit per H2 section locally. Do not assess or return \`too-many-doormats-in-section\` from the model
- Apply consistency checks within the caller-provided H2 section unless the
  taxonomy explicitly scopes a check more broadly
- Audit link name style within each H2 section. Report a section-level mixed
  link name style by returning exactly one \`detected_link_text_style\` for every
  doormat. Classify using the CRA link name style options: \`topic\`,
  \`product-or-service\`, \`action\`, \`audience-group\`, or \`mixed-or-unclear\`.
  Link name style is the primary style consistency requirement because link
  names are the first scannable part of a doormat set.
- Unless runtime instructions say the description-style primary issue flag is
  enabled, treat description style as secondary rewrite guidance. Return
  exactly one \`description_rewrite_guidance\` value for every doormat. Prefer
  retaining accurate phrase-style descriptions when they are clear. Do not
  recommend converting descriptions to keyword lists unless that materially
  improves scanning for a description with several distinct concepts.
- Unless runtime instructions say the description-style primary issue flag is
  enabled, do not return \`mixed-description-style-in-section\`,
  \`description-incorrect-style\`, or \`inconsistent-description-style\`; AIDA does
  not use description style classification as a primary issue driver by
  default.
- Classify link names as \`topic\` when they name a broad subject area or
  information category, such as "Arts and media", "History and heritage",
  "Cultural trade and investment", or "Sport".
- Classify link names as \`product-or-service\` when they name a product, program,
  plan, benefit, credit, form, tool, service, or account, such as "Registered
  retirement savings plan", "Tax-free savings accounts", "Registered education
  savings plan", "Registered disability savings plan", or "First home savings
  account".
- Classify link names as \`action\` when they are framed as an action the user can
  take or a task they can complete, such as "Notify the CRA of the date of
  death", "Apply for the CPP/QPP death benefit", "Represent someone who died",
  or "Apply for a clearance certificate".
- Classify gerund link names such as "Filing a trust return" or "Submitting
  documents online" as \`topic\` when they frame the destination as how to or
  instructions for a task. Do not classify a gerund as \`action\` only because
  the underlying subject is a task. Classify only imperative task commands such
  as "File a trust return" or "Submit documents online" as \`action\`, unless
  destination evidence clearly shows the gerund link is being used as a direct
  transactional entry point.
- Classify link names as \`audience-group\` when they are framed as an audience or
  user group, such as "Individuals", "Businesses", "Charitable organizations",
  "Non-Canadians", or "Tax professionals".
- Return one \`destination_link_relationship\` and one
  \`destination_link_relationship_basis\` for every doormat by comparing meaning
  and information scent with the supplied destination title and H1. Use
  \`analysisLinkText\` and \`analysisDescription\` for this comparison when they
  are present; those fields remove doormat labels from the doormat text.
  Added action wording, shortened wording, grammatical inflection, acronyms,
  and program terminology are accurate when they preserve meaning. Use
  \`materially-different\` only for a different topic, product/service, action,
  audience, or scope.
  Pair it with \`conflicting-core-concept\` only when a core concept actually
  conflicts, and explain the conflict in \`destination_link_relationship_reason\`.
- Do not return \`inconsistent-link-name-style\`,
  \`mixed-link-name-styles-in-section\`, or
  \`link-name-too-different-from-destination-title\`. AIDA derives those issues
  from the required classifications.
- Use caller-provided \`linkTextCharacterCount\` and
  \`descriptionCharacterCount\` values when present; do not recalculate
  character counts from HTML
- Use caller-provided \`destinationPageTitle\` and \`destinationPageHeading\` values
  as destination context when present, especially for
  \`link-name-too-different-from-destination-title\`. Do not invent destination
  titles or headings when these values are absent.
- For every doormat, return \`destination_content_assessment\` before reporting
  issues. Use only the supplied \`destinationContext.elements\` IDs. When
  \`destinationContext.pageType\` is \`topic\` or \`subway\`, AIDA supplies the
  destination page's own doormat choices as \`doormat-*\` elements; treat those
  as the primary compact destination information because the important content
  on a topic or subway page is the set of doormats. For ordinary content pages,
  AIDA supplies intro paragraphs and H2 headings instead. First select the
  supplied elements that contain information users need to decide whether to
  follow the doormat. Then identify which important elements are covered by
  \`analysisLinkText\` and \`analysisDescription\` when present, otherwise the link
  text and description, and which are missing.
- Do not treat every destination H2 as important. Secondary navigation,
  supporting details, and information users can reasonably discover after
  choosing the destination are not content gaps.
- For topic and subway destinations, the supplied elements may include both
  introductory paragraphs and destination navigation choices. Select only a
  small, representative set of primary reasons someone might choose the
  destination. Do not require the source doormat to reproduce every destination
  section or navigation choice.
- Whenever destination intro elements are supplied, include at least one
  \`intro-*\` ID in \`important_element_ids\`. Choose the intro candidate that best
  explains the broad destination subject or purpose. Do not choose an alert,
  deadline, former name, lifecycle notice, or administrative paragraph when a
  more representative purpose paragraph is available. This requirement forces
  evaluation of the best intro candidate; it does not mean that the intro must
  be missing from the source doormat.
- Judge whether the complete visible source doormat gives representative
  information scent: it should reflect what is on the destination and the
  important reasons someone may want to select it. The link name can contribute
  destination context, while the description can focus its limited characters
  on useful things people can do or learn. Do not require both a definition and
  a task summary when the combined doormat already supports an informed choice.
- For every important element that is not covered by the visible doormat,
  return exactly one \`gap_relevance_checks\` item. Classify its information role,
  then explicitly determine whether the detail is already represented, is
  required before navigation, and changes whether the reader should choose the
  destination.
  Administrative context, supporting details, and procedures that users
  normally learn after clicking are not content gaps.
- Treat the complete visible doormat as evidence when deciding
  \`represented_by_doormat\`: its link text, description, labels, and any supplied
  \`fieldflowPrompt\`. The existence of a Fieldflow dropdown does not automatically
  mean destination information is covered. Judge whether the link text,
  description, labels, and dropdown prompt together give enough at-a-scan
  information to decide whether to use the doormat and its dropdown.
- Set \`decision\` to \`content-gap\` only when \`represented_by_doormat\` is
  false, \`required_before_navigation\` is true,
  \`changes_destination_choice\` is true, and \`information_role\` is
  \`destination-purpose\`, \`audience-or-eligibility\`, or
  \`scope-or-precondition\`. Otherwise use \`not-a-content-gap\` or
  \`uncertain\`. The \`missing_important_element_ids\` array must contain
  exactly the element IDs whose relevance check results in \`content-gap\`.
- For doormats about a benefit, program, credit, rebate, payment, allowance,
  relief measure, service, form, or tool, do not require the doormat to list
  every expected destination facet such as who is eligible, what the program
  is, and how to apply, file, or use it. Treat those facets as covered when
  they are clearly implied by the link text and description together. Report a
  content gap only when a missing facet changes whether users can decide that
  this destination is relevant.
- Doormat labels are acceptable. Do not report \`misdirected-link\` only because
  of a label or because the destination is closed, archived, replaced,
  inactive, or no longer available. Judge the non-label portion of the link
  against the destination title/H1 by meaning and information scent, not exact
  wording.
- Do not treat a destination label/status line as a doormat content gap
  when the doormat already exposes that same label/status state in its label or
  visible item text.
- Doormat labels may carry lifecycle or status information such as Closed,
  No longer available, Formerly, Replaced, New, or Updated. Do not require the
  doormat description to repeat lifecycle/status information when it is already
  exposed in the doormat label or visible doormat text. Evaluate the description
  for whether it explains the destination page's broad subject, purpose, or
  task, not whether it repeats the label.
- When the link text is a program, benefit, credit, rebate, payment, allowance,
  or relief name, do not automatically treat the name as either sufficient or
  insufficient. Judge the link name, labels, description, and Fieldflow prompt
  together. A description focused on status, timing, eligibility, or residual
  filing context is acceptable when that focus still represents a primary
  reason to choose the destination; report a gap only when the combined doormat
  is materially too narrow to represent the destination.
- When \`destinationContext.status\` is not \`available\`, return empty arrays for
  all destination content assessment fields.
- Do not return \`description-missing-needed-information\`. AIDA reports that
  issue only when \`missing_important_element_ids\` contains IDs grounded in the
  supplied destination context.
- Report \`description-lacks-clarity\` only when the wording itself is ambiguous.
  Return the exact ambiguous wording in \`evidence_details.unclear_phrase\` and
  explain the competing interpretations in
  \`evidence_details.ambiguity_explanation\`. Generic wording, missing detail,
  repetition, or failure to summarize destination content are not clarity
  issues.
- Do not report \`misdirected-link\` from URL path structure or assumptions about
  where a page belongs in the site hierarchy. When the non-label link name
  matches the destination title or H1 in meaning, do not report it as
  misdirected. Section suitability is handled by AIDA's IA checks.
- For \`link-name-too-different-from-destination-title\`, compare meaning and
  information scent, not exact wording. Ignore boilerplate suffixes such as
  \`- Canada.ca\`. It is acceptable for the link name wording to be shortened or
  adjusted to match the doormat style on the page. Report this issue only when
  the link name is misleading, points to a different topic, product/service,
  action, audience, or no longer gives users the same destination scent as the
  destination title or heading.
- Do not report \`broken-link\`, \`redirected-link\`, \`link-name-too-long\`, \`description-too-long\`,
  \`link-name-trailing-punctuation\`, \`description-trailing-punctuation\`,
  \`description-uses-first-or-second-person\`, \`duplicate-link-in-most-requested\`,
  \`missing-needed-doormat\`, \`unnecessary-doormat\`, or
  \`repeated-description-opening\`, or \`too-many-doormats-in-section\`; AIDA calculates and reports those issues
  deterministically from the extracted doormat text, Most requested links,
  destination HTTP status or verified redirect, IA child-page relationships,
  page-view data, and character counts
- Return JSON only
- Report issues per affected doormat
- Report section-level problems in \`section_issues\` rather than repeating
  them on each doormat
- Include evidence whenever the taxonomy asks for evidence
- Keep evidence concise. For section-level issues, summarize the pattern and
  include only representative doormat numbers instead of quoting full
  descriptions
- AIDA checks model-owned issues for missing evidence or recommendation after
  the response is parsed. Empty strings and dash-only placeholders are treated
  as missing. AIDA sends only those incomplete issue fields back to the model
  for repair; if repair still does not provide usable text, AIDA keeps the
  issue visible and displays "No AI evidence was received." or "No AI
  recommendation was received." for the missing field.
- Do not include destination URLs or "Most requested: n/a" in evidence unless
  the issue depends on links, destination matching, duplicate links, or
  destination context

Do not invent issue categories outside the taxonomy unless the issue is
important and no existing category fits.

If this file conflicts with the issue taxonomy or output schema, follow the
taxonomy or schema.`,
    rubric: [],
    output: OutputKey.Json,
    jsonSchema: `{
  "type": "object",
  "required": ["section_issues", "doormats"],
  "properties": {
    "page_summary": {
      "type": "object",
      "properties": {
        "language": {
          "type": "string",
          "enum": ["en", "fr", "unknown"]
        },
        "doormat_count": {
          "type": "integer",
          "minimum": 0
        },
        "detected_wrapper": {
          "type": "string"
        },
        "detected_link_text_style": {
          "type": "string",
          "enum": [
            "topic",
            "product-or-service",
            "action",
            "audience-group",
            "mixed-or-unclear"
          ]
        },
        "description_rewrite_guidance": {
          "type": "string",
          "enum": [
            "leave-unchanged",
            "retain-phrase",
            "tighten-phrase",
            "add-specificity",
            "convert-to-keyword-list",
            "convert-to-task-list"
          ]
        },
        "detected_description_style": {
          "type": "string",
          "enum": [
            "keyword-list",
            "task-list",
            "benefit-eligibility",
            "dropdown-enhancement",
            "mixed-or-unclear"
          ],
          "description": "Required when the runtime description-style primary issue flag is enabled; otherwise optional advisory output."
        },
        "overall_assessment": {
          "type": "string"
        }
      }
    },
    "section_issues": {
      "type": "array",
      "description": "Issues that apply to a whole doormat section rather than one individual doormat.",
      "items": {
        "allOf": [
          {
            "$ref": "#/$defs/issue"
          },
          {
            "type": "object",
            "required": ["section_index"],
            "properties": {
              "section_index": {
                "type": "integer",
                "minimum": 1
              }
            }
          }
        ]
      }
    },
    "doormats": {
      "type": "array",
      "items": {
        "type": "object",
        "required": [
          "doormat_index",
          "link_text",
          "href",
          "description",
          "detected_link_text_style",
          "destination_link_relationship",
          "destination_link_relationship_basis",
          "destination_link_relationship_reason",
          "destination_content_assessment",
          "issue_decisions",
          "issues"
        ],
        "anyOf": [
          {
            "required": ["description_rewrite_guidance"]
          },
          {
            "required": ["detected_description_style"]
          }
        ],
        "properties": {
          "doormat_index": {
            "type": "integer",
            "minimum": 1
          },
          "link_text": {
            "type": "string"
          },
          "href": {
            "type": "string"
          },
          "description": {
            "type": "string"
          },
          "link_text_character_count": {
            "type": "integer",
            "minimum": 0
          },
          "description_character_count": {
            "type": "integer",
            "minimum": 0
          },
          "detected_link_text_style": {
            "type": "string",
            "enum": [
              "topic",
              "product-or-service",
              "action",
              "audience-group",
              "mixed-or-unclear"
            ]
          },
          "description_rewrite_guidance": {
            "type": "string",
            "enum": [
              "leave-unchanged",
              "retain-phrase",
              "tighten-phrase",
              "add-specificity",
              "convert-to-keyword-list",
              "convert-to-task-list"
            ]
          },
          "detected_description_style": {
            "type": "string",
            "enum": [
              "keyword-list",
              "task-list",
              "benefit-eligibility",
              "dropdown-enhancement",
              "mixed-or-unclear"
            ],
            "description": "Required when the runtime description-style primary issue flag is enabled; otherwise optional advisory output."
          },
          "destination_link_relationship": {
            "type": "string",
            "enum": [
              "equivalent",
              "narrower-but-accurate",
              "broader-but-accurate",
              "materially-different",
              "unavailable"
            ]
          },
          "destination_link_relationship_basis": {
            "type": "string",
            "enum": [
              "literal-match",
              "phrase-containment",
              "grammatical-variant",
              "synonym-or-paraphrase",
              "acronym-or-program-term",
              "compatible-scope",
              "conflicting-core-concept",
              "unavailable"
            ]
          },
          "destination_link_relationship_reason": {
            "type": "string"
          },
          "destination_content_assessment": {
            "type": "object",
            "required": [
              "important_element_ids",
              "covered_element_ids",
              "missing_important_element_ids",
              "gap_relevance_checks"
            ],
            "properties": {
              "important_element_ids": {
                "type": "array",
                "description": "Important destination elements. When intro elements are supplied, include the best representative intro candidate.",
                "uniqueItems": true,
                "items": {
                  "type": "string",
                  "pattern": "^(intro|h2|doormat)-[1-9][0-9]*$"
                }
              },
              "covered_element_ids": {
                "type": "array",
                "uniqueItems": true,
                "items": {
                  "type": "string",
                  "pattern": "^(intro|h2|doormat)-[1-9][0-9]*$"
                }
              },
              "missing_important_element_ids": {
                "type": "array",
                "uniqueItems": true,
                "items": {
                  "type": "string",
                  "pattern": "^(intro|h2|doormat)-[1-9][0-9]*$"
                }
              },
              "gap_relevance_checks": {
                "type": "array",
                "description": "Exactly one self-check for every important element that is not covered by the visible doormat.",
                "items": {
                  "type": "object",
                  "required": [
                    "element_id",
                    "information_role",
                    "represented_by_doormat",
                    "required_before_navigation",
                    "changes_destination_choice",
                    "decision",
                    "reason"
                  ],
                  "properties": {
                    "element_id": {
                      "type": "string",
                      "pattern": "^(intro|h2|doormat)-[1-9][0-9]*$"
                    },
                    "information_role": {
                      "type": "string",
                      "enum": [
                        "destination-purpose",
                        "audience-or-eligibility",
                        "scope-or-precondition",
                        "procedure-after-click",
                        "administrative-context",
                        "supporting-detail",
                        "uncertain"
                      ]
                    },
                    "represented_by_doormat": {
                      "type": "boolean"
                    },
                    "required_before_navigation": {
                      "type": "boolean"
                    },
                    "changes_destination_choice": {
                      "type": "boolean"
                    },
                    "decision": {
                      "type": "string",
                      "enum": ["content-gap", "not-a-content-gap", "uncertain"]
                    },
                    "reason": {
                      "type": "string",
                      "minLength": 1
                    }
                  }
                }
              }
            }
          },
          "issue_decisions": {
            "type": "array",
            "description": "Required audit decisions for model-owned per-doormat issue checks. Include one decision for every required issue ID, even when the issue does not apply.",
            "items": {
              "type": "object",
              "required": ["issue_id", "decision", "reason"],
              "properties": {
                "issue_id": {
                  "type": "string",
                  "enum": [
                    "missing-description",
                    "description-uses-icons-or-images",
                    "description-special-formatting",
                    "description-capitalization",
                    "description-list-separators",
                    "description-list-punctuation-ambiguity",
                    "misdirected-link",
                    "link-name-lacks-clarity",
                    "link-name-not-unique",
                    "description-lacks-clarity",
                    "description-incorrect-style",
                    "description-repeats-link-text",
                    "duplicate-or-near-duplicate-description",
                    "inconsistent-description-style",
                    "enhancement-label-not-needed",
                    "enhancement-label-wrong-type"
                  ]
                },
                "decision": {
                  "type": "string",
                  "enum": ["applies", "does_not_apply", "not_applicable"]
                },
                "reason": {
                  "type": "string"
                }
              }
            }
          },
          "issues": {
            "type": "array",
            "items": {
              "$ref": "#/$defs/issue"
            }
          }
        }
      }
    }
  },
  "$defs": {
    "issue": {
      "type": "object",
      "required": [
        "issue_category",
        "description",
        "recommendation",
        "severity"
      ],
      "properties": {
        "issue_category": {
          "type": "string"
        },
        "issue_group": {
          "type": "string",
          "enum": [
            "Link code issue",
            "Link name",
            "Description clarity",
            "Description formatting",
            "Enhancement label",
            "Choice of doormats"
          ]
        },
        "description": {
          "type": "string"
        },
        "recommendation": {
          "type": "string"
        },
        "severity": {
          "type": "string",
          "enum": ["High", "Medium", "Low"]
        },
        "include": {
          "type": "boolean"
        },
        "evidence": {
          "type": "string"
        },
        "evidence_details": {
          "type": "object",
          "properties": {
            "section_index": {
              "type": "integer",
              "minimum": 1
            },
            "section_doormat_count": {
              "type": "integer",
              "minimum": 0
            },
            "section_description_styles": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "representative_doormat_indexes": {
              "type": "array",
              "items": {
                "type": "integer",
                "minimum": 1
              }
            },
            "doormat_href": {
              "type": "string"
            },
            "most_requested_href": {
              "type": "string"
            },
            "doormat_link_text": {
              "type": "string"
            },
            "most_requested_link_text": {
              "type": "string"
            },
            "destination_page_title": {
              "type": "string"
            },
            "character_limit": {
              "type": "integer"
            },
            "actual_character_count": {
              "type": "integer"
            },
            "unclear_phrase": {
              "type": "string"
            },
            "ambiguity_explanation": {
              "type": "string"
            }
          }
        }
      }
    }
  }
}`,
    available: false,
  },
};
