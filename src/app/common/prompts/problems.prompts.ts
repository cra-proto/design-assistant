import { OutputKey, ProblemsPromptKey, PromptConfig, RoleKey } from './_prompt.enum';

export const ProblemPrompts = {
  [ProblemsPromptKey.AlertsProblems]: {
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
  [ProblemsPromptKey.DoormatIssues]: {
    role: RoleKey.ContentDesigner,
    task: {
      sections: [
        {
          key: 'purpose',
          label: 'dev.prompts.doormatIssues.purpose',
          content: `# Topic doormat issue analysis
Analyze every supplied doormat in the current H2 section.`,
        },
        {
          key: 'analysisInstructions',
          label: 'dev.prompts.doormatIssues.analysisInstructions',
          content: `- Evaluate every doormat independently using the same reporting threshold.
- Treat caller-provided indexes, section metadata, character counts, link
  text, descriptions, destination context, and opposite-language data as
  authoritative.
- Keep evidence concise and grounded in supplied content.`,
        },
        {
          key: 'precedence',
          label: 'dev.prompts.doormatIssues.precedence',
          content: `If this task conflicts with the issue contract or output schema, follow the
contract or schema.`,
        },
      ],
    },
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
              "required": ["issue_id", "decision"],
              "allOf": [
                {
                  "if": {
                    "properties": {
                      "issue_id": { "not": { "const": "description-repeats-link-text" } }
                    },
                    "required": ["issue_id"]
                  },
                  "then": {
                    "required": ["reason"],
                    "properties": {
                      "reason": { "type": "string", "minLength": 1 }
                    }
                  }
                },
                {
                  "if": {
                    "properties": {
                      "issue_id": { "const": "description-repeats-link-text" },
                      "decision": { "enum": ["applies", "does_not_apply"] }
                    },
                    "required": ["issue_id", "decision"]
                  },
                  "then": {
                    "required": [
                      "link_meaning",
                      "description_meaning",
                      "description_added_information",
                      "adds_distinct_information"
                    ]
                  }
                }
              ],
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
                },
                "link_meaning": {
                  "type": "string",
                  "description": "Required for description-repeats-link-text when the description is non-empty. Summarize the meaning of the link name."
                },
                "description_meaning": {
                  "type": "string",
                  "description": "Required for description-repeats-link-text when the description is non-empty. Summarize the meaning of the description."
                },
                "description_added_information": {
                  "type": "array",
                  "description": "Required for description-repeats-link-text. Concrete information not already communicated or clearly implied by the link name.",
                  "items": {
                    "type": "string"
                  }
                },
                "adds_distinct_information": {
                  "type": "boolean",
                  "description": "Required for description-repeats-link-text. True only when description_added_information contains concrete added meaning."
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
    pipeline: {
      compactCategoryKeys: ['id', 'label', 'group', 'severity', 'condition', 'recommendation', 'reporting', 'evidence_required', 'severity_override'],
      modelContract: {
        evidence_style: {
          instruction: 'Keep evidence concise. Do not quote full doormat descriptions unless the exact wording is needed to prove the issue.',
          section_level_issues: 'Aim for under 180 characters. Summarize the pattern and include only representative doormat numbers. Do not list every doormat.',
          doormat_level_issues: 'Keep evidence concise. State the concrete fact and avoid repeating full link text or description text unless needed.',
          url_evidence:
            "Do not include doormat_href, most_requested_href, destination URLs, or 'Most requested: n/a' in evidence unless the issue depends on broken links, misdirected links, duplicate links, destination-title comparison, or destination context.",
          mixed_description_style:
            'Unless runtime instructions say the description-style primary issue flag is enabled, do not report mixed-description-style-in-section. Description style is secondary rewrite guidance, not a primary issue driver by default.',
          runtime_missing_field_guardrail:
            "AIDA treats empty strings and dash-only placeholders as missing evidence or recommendation for model-owned issues. It sends only the incomplete issue fields back to the model for repair. If repair still returns unusable text, AIDA keeps the issue visible and displays 'No AI evidence was received.' or 'No AI recommendation was received.' for the missing field.",
        },
        runtime_editorial_evidence_overrides: {
          'description-lacks-clarity':
            'Report only genuinely ambiguous wording. evidence_details.unclear_phrase must quote an exact phrase from the description and evidence_details.ambiguity_explanation must explain competing interpretations. Generic wording, missing detail, repetition, and incomplete destination coverage are not clarity issues.',
          'description-list-punctuation-ambiguity':
            "Report only when list punctuation creates at least two materially different plausible readings. evidence_details.ambiguous_span must quote an exact span from the description, and first_possible_reading and second_possible_reading must state the two different interpretations. The presence or absence of 'and', 'et', or an Oxford comma alone is not evidence of ambiguity.",
          'link-name-not-unique':
            'Compare every doormat link name with every other link name in the same H2 section. For different destinations, report identical or near-identical names and names that do not clearly communicate the different information or tasks users can find or do on those pages. Use destination title, H1, and destination context to confirm the intended distinction. Do not flag shared keywords or a consistent grammatical pattern when each name still provides a distinct choice. Matching text for the same destination is not a uniqueness issue. Report the issue on the affected doormat and identify the compared link name and missing destination distinction in the evidence.',
          'misdirected-link':
            "Do not infer misdirection from URL path structure, site hierarchy, section placement, labels, or closed/archived/replaced destination states. Doormat labels are acceptable when the substantive link text still matches the destination title or H1 in meaning. Do not require exact wording. Section suitability is handled by AIDA's IA checks.",
        },
        required_per_doormat_issue_decisions: {
          instruction:
            "For every doormat, return issue_decisions with exactly one decision for each listed model-owned per-doormat check. Complete these decisions before writing the issues array. Do not let the presence or absence of severe issues on one doormat change the threshold for another doormat. For description-repeats-link-text on a non-empty description, also return link_meaning, description_meaning, description_added_information, and adds_distinct_information. Judge meaning, not word overlap. Apply an information-loss test: list only concrete information users would lose if the description were removed that is not already communicated or clearly implied by the link name. Synonyms, grammatical expansion, and already-implied concepts are not added information. When adds_distinct_information is false, description_added_information must be empty and the decision must be applies. When true, description_added_information must contain at least one concrete item and the decision must be does_not_apply. Example: for the link 'What's new and updated for payroll', 'Recent developments and announcements' adds no distinct information, while 'Legislative changes, CRA administrative policies, consultations and upcoming webinars' adds concrete scope. For an empty description, use not_applicable.",
          decision_values: ['applies', 'does_not_apply', 'not_applicable'],
          issue_ids: [
            'missing-description',
            'description-uses-icons-or-images',
            'description-special-formatting',
            'description-capitalization',
            'description-list-separators',
            'description-list-punctuation-ambiguity',
            'misdirected-link',
            'link-name-lacks-clarity',
            'link-name-not-unique',
            'description-lacks-clarity',
            'description-repeats-link-text',
            'duplicate-or-near-duplicate-description',
            'enhancement-label-not-needed',
            'enhancement-label-wrong-type',
          ],
        },
        style_detection: {
          required: true,
          link_text_styles: ['topic', 'product-or-service', 'action', 'audience-group', 'mixed-or-unclear'],
          link_text_style_definitions: {
            topic: 'A broad subject area or information category that names what the destination is about, such as Arts and media, History and heritage, Cultural trade and investment, or Sport.',
            'product-or-service':
              'A named product, program, plan, benefit, credit, form, tool, service, or account, such as Registered retirement savings plan, Tax-free savings accounts, Registered education savings plan, Registered disability savings plan, or First home savings account.',
            action:
              'A link name framed as an imperative action the user can take or a task they can complete, such as Notify the CRA of the date of death, Apply for the CPP/QPP death benefit, Represent someone who died, or Apply for a clearance certificate. Classify gerund link names such as Filing a trust return or Submitting documents online as topic when they frame the destination as how to or instructions for a task. Do not classify a gerund as action only because the underlying subject is a task, unless destination evidence clearly shows the gerund link is being used as a direct transactional entry point.',
            'audience-group': 'A link name framed as an audience or user group, such as Individuals, Businesses, Charitable organizations, Non-Canadians, or Tax professionals.',
            'mixed-or-unclear': 'Use only when the link name genuinely cannot be assigned one of the other styles.',
          },
          instruction:
            'Return exactly one allowed detected_link_text_style for every doormat. Link text style is the primary style consistency contract. Unless runtime instructions say the description-style primary issue flag is enabled, return description_rewrite_guidance for descriptions and do not use description style as a primary consistency issue. AIDA aggregates link style classifications into section mixes and individual outliers. Do not return mixed-link-name-styles-in-section or inconsistent-link-name-style directly.',
        },
        destination_content_assessment: {
          required: true,
          instruction:
            'For every doormat, assess the supplied destinationContext before reporting issues. Select important_element_ids only from supplied destinationContext.elements IDs. For topic and subway destinations, AIDA supplies both introductory paragraph candidates and destination navigation choices. Select only a small, representative set of primary reasons someone might choose the destination; do not require the source doormat to reproduce every destination section or navigation choice. Whenever intro elements are supplied, important_element_ids must include at least one intro ID. Choose the intro candidate that best explains the broad destination subject or purpose; do not choose an alert, deadline, former name, lifecycle notice, or administrative paragraph when a more representative purpose paragraph is available. This forces evaluation of the best intro candidate but does not mean it must be missing from the source doormat. For ordinary content pages, AIDA supplies intro and H2 element IDs instead; do not select every H2 automatically. Mark an element important only when users need it to decide whether this destination is relevant. Compare analysisLinkText and analysisDescription when present, otherwise compare link text and description, when determining coverage. Treat the complete visible source doormat as coverage evidence: link text, description, labels, and fieldflowPrompt. The existence of a Fieldflow dropdown does not automatically mean destination information is covered. Judge whether the visible doormat and dropdown prompt together give enough at-a-scan information to decide whether to use the doormat and its dropdown. Judge representative information scent rather than requiring a fixed formula: the link name can contribute destination context, while the description can focus its limited characters on important things people can do or learn. Do not require both a definition and a task summary when the combined doormat already supports an informed choice. Doormat labels may carry lifecycle or status information such as Closed, No longer available, Formerly, Replaced, New, or Updated. Do not require the doormat description to repeat lifecycle/status information when it is already exposed in the doormat label or visible doormat text. When the link text is a program, benefit, credit, rebate, payment, allowance, or relief name, do not automatically treat the name as either sufficient or insufficient. A description focused on status, timing, eligibility, or residual filing context is acceptable when that focus still represents a primary reason to choose the destination; report a gap only when the combined doormat is materially too narrow to represent the destination. For every important element that is not covered, return exactly one gap_relevance_checks item. A content gap requires information_role destination-purpose, audience-or-eligibility, or scope-or-precondition; represented_by_doormat false; required_before_navigation true; changes_destination_choice true; decision content-gap; and a non-empty reason. Administrative context, supporting details, and procedures learned after clicking are not content gaps. missing_important_element_ids must contain exactly the element IDs whose relevance checks pass all of those gates. When destinationContext.status is not available, return empty arrays, including gap_relevance_checks.',
          model_must_not_report:
            'Do not return description-missing-needed-information as an issue. AIDA validates the assessment IDs against the extracted destination context and creates the issue locally.',
          important_element_examples: [
            'A primary audience or eligibility condition needed to know whether the destination applies.',
            'A major task, service, option, deadline, document, or outcome needed to distinguish the destination.',
            'A destination section that materially changes what users should expect after following the link.',
          ],
          not_important_by_default: [
            'Every H2 merely because it exists.',
            'Secondary navigation, contact information, related links, or supporting details.',
            'Information users can reasonably discover after they have correctly chosen the destination.',
          ],
        },
        destination_link_relationship: {
          required: true,
          allowed_values: ['equivalent', 'narrower-but-accurate', 'broader-but-accurate', 'materially-different', 'unavailable'],
          allowed_bases: [
            'literal-match',
            'phrase-containment',
            'grammatical-variant',
            'synonym-or-paraphrase',
            'acronym-or-program-term',
            'compatible-scope',
            'conflicting-core-concept',
            'unavailable',
          ],
          instruction:
            'Compare link meaning and information scent with the supplied destination title and H1. Use analysisLinkText and analysisDescription for this comparison when present; those fields remove doormat labels from the doormat text. Added action wording, shortened wording, grammatical inflection, synonyms, paraphrases, acronyms, and program terminology remain accurate when they preserve meaning. Return the relationship basis separately. Use materially-different with conflicting-core-concept only for a different topic, product/service, action, audience, or scope and explain the conflict in destination_link_relationship_reason. AIDA creates link-name-too-different-from-destination-title only from that grounded pair.',
        },
        style_inconsistency_reporting: {
          minimum_standard:
            'Do not report a style inconsistency just because descriptions are not identical. Unless runtime instructions say the description-style primary issue flag is enabled, description style is secondary rewrite guidance. Use description_rewrite_guidance to recommend the smallest useful edit and preserve clear phrases. Link text style remains the primary consistency contract.',
          dominant_style_required: true,
          outlier_only_reporting: true,
          mixed_section_reporting_allowed: 'Only when runtime instructions say the description-style primary issue flag is enabled and the mix materially reduces scannability or comparison.',
          different_style_required: true,
          same_style_is_not_inconsistent: 'If dominant_style and outlier_style are the same link style label, do not report inconsistent-link-name-style.',
          description_style_issue_ids:
            'Return description-incorrect-style, mixed-description-style-in-section, or inconsistent-description-style only when runtime instructions say the description-style primary issue flag is enabled.',
          forbidden_style_evidence_terms: ['verbose', 'longer', 'more detailed', 'more complex', 'length', 'too long', 'long'],
          do_not_report_when: [
            'Most or all doormats would receive the same style inconsistency issue.',
            'The issue depends only on description style classification.',
            'The only evidence is that descriptions have different topics, lengths, or wording.',
            'The only evidence is that one description is longer, more detailed, or more complex than descriptions in the same style category.',
            'The doormat has description-too-long and the style concern depends on the description being long, verbose, detailed, or complex.',
            "The style difference does not reduce clarity, scannability, or the user's ability to compare choices.",
          ],
          use_other_issue_instead: [
            'Use description-too-long for length issues.',
            'Use description-lacks-clarity for unclear descriptions. For incomplete descriptions, return a grounded destination_content_assessment so AIDA can determine whether a content-gap issue applies.',
            'Use description_rewrite_guidance when a description would benefit from phrase retention, tightening, specificity, or conversion to a list.',
          ],
          evidence_required: ['dominant_style', 'outlier_style', 'why_this_doormat_is_an_outlier'],
          evidence_format:
            'Evidence for link style outlier inconsistency must explicitly state dominant_style and outlier_style using two different values from the allowed link style list. Keep evidence concise. Do not use length, verbosity, detail level, or complexity as the reason.',
          severity_default: 'Low',
          severity_escalation: 'Use Medium only when the outlier style makes the doormat harder to compare with the rest of the set.',
        },
        link_name_style_reporting: {
          minimum_standard:
            'Return detected_link_text_style for every doormat using the CRA link name style options: topic, product-or-service, action, audience-group, or mixed-or-unclear. AIDA uses mixed-link-name-styles-in-section when an H2 section has multiple represented styles and inconsistent-link-name-style only for one or two outliers from a dominant style.',
          reporting:
            'Do not return mixed-link-name-styles-in-section or inconsistent-link-name-style directly. AIDA derives them from the classifications and does not report individual outliers when the section is mixed.',
          do_not_report_when: [
            'Most or all doormats in the section would receive the same link-name style issue.',
            'The section is internally consistent even if another section uses a different style.',
            'The only issue is that the link text is too long.',
          ],
        },
      },
      modelIssueCategories: [
        {
          id: 'misdirected-link',
          group: 'Link code issue',
          label: 'Misdirected link',
          severity: 'High',
          condition: 'The doormat link points to the wrong page or wrong anchored location for the substantive, non-label meaning of the link text and description.',
          recommendation: 'Update the href so the doormat points to the intended destination page or anchor.',
          reporting:
            'Report only when the non-label portion of the doormat points to a different destination topic, product/service, action, audience, or scope than the destination title or H1. Do not report because a destination is closed, archived, replaced, inactive, no longer available, or carries a visible label. Do not require exact title/H1 wording when the meaning and information scent match.',
        },
        {
          id: 'link-name-lacks-clarity',
          group: 'Link name',
          label: 'Link name lacks clarity',
          severity: 'High',
          condition: 'The link text does not provide a clear choice or does not help users decide whether the destination is relevant.',
          recommendation: 'Rewrite the link text so it clearly identifies the destination information, service, task, or audience.',
        },
        {
          id: 'link-name-not-unique',
          group: 'Link name',
          label: 'Link name is not distinct enough',
          severity: 'High',
          condition:
            'Compared with other doormat links in the same H2 section, links to different destinations are identical, nearly identical, or do not clearly communicate the different information or tasks users can find or do on those pages. Shared keywords and consistent grammatical patterns are acceptable when each link still provides a distinct choice. Matching link text for the same destination is not a uniqueness issue.',
          recommendation:
            'Revise each link name so it clearly identifies the distinct information or task available at its destination. Use the destination title, H1, and purpose context to add the shortest meaningful distinguishing words. The link does not need to exactly match the destination page title or be unique across Canada.ca.',
          reporting:
            'Report this issue on an affected doormat. In the evidence, identify the other doormat link name being compared and state which destination distinction the link texts fail to communicate.',
        },
        {
          id: 'description-lacks-clarity',
          group: 'Description clarity',
          label: 'Description lacks clarity',
          severity: 'High',
          condition:
            'The description contains an exact phrase with at least two materially different plausible interpretations. Generic wording, missing detail, repetition, and incomplete destination coverage are not clarity issues.',
          recommendation: 'Rewrite or repunctuate the ambiguous phrase with the smallest change that makes the intended meaning clear.',
        },
        {
          id: 'description-incorrect-style',
          group: 'Description clarity',
          label: 'Description has an unsuitable style',
          severity: 'Medium',
          condition: 'Use only when runtime instructions say the description-style primary issue flag is enabled and the description form materially reduces clarity or scanning for this destination.',
          recommendation: 'Use the description form that best communicates the destination intent. Do not force a clear phrase into a keyword list solely for consistency.',
        },
        {
          id: 'description-repeats-link-text',
          group: 'Description clarity',
          label: 'Description repeats link text',
          severity: 'Medium',
          condition: 'The description substantially restates the link text without adding useful decision-making information.',
          recommendation: 'Add useful information beyond the link text. Keep necessary repetition when it preserves scope or makes the added information clear.',
        },
        {
          id: 'duplicate-or-near-duplicate-description',
          group: 'Description clarity',
          label: 'Duplicate description',
          severity: 'High',
          condition: 'Two or more doormats have identical or nearly identical descriptions.',
          recommendation: 'Rewrite each description so users can tell the doormats apart.',
        },
        {
          id: 'mixed-description-style-in-section',
          group: 'Description clarity',
          label: 'Mixed description styles in section',
          severity: 'Low',
          condition:
            'Use only when runtime instructions say the description-style primary issue flag is enabled and the section mixes description styles in a way that materially reduces scannability or comparison.',
          recommendation: 'Align descriptions only where the style mix reduces clarity or comparison; preserve clear phrasing that suits the destination intent.',
          reporting: 'When the feature flag is disabled, return description_rewrite_guidance instead and do not return this issue.',
          evidence_required: ['section_description_styles', 'representative_doormat_indexes', 'why_the_mix_reduces_scannability'],
        },
        {
          id: 'inconsistent-description-style',
          group: 'Description clarity',
          label: 'Inconsistent description style',
          severity: 'Low',
          condition:
            'Use only when runtime instructions say the description-style primary issue flag is enabled and one or two descriptions are clear outliers from a dominant section style in a way that reduces comparison.',
          recommendation: 'Align the outlier with the section where that improves comparison, without forcing a clear phrase into a keyword list solely for consistency.',
          evidence_required: ['dominant_style', 'outlier_style', 'why_this_doormat_is_an_outlier'],
        },
        {
          id: 'description-list-punctuation-ambiguity',
          group: 'Description clarity',
          label: 'List punctuation creates ambiguity',
          severity: 'Medium',
          condition:
            "List punctuation permits at least two materially different plausible readings of which words belong together or which concepts are separate list items. Do not report merely because a clear list includes or omits 'and', 'et', or an Oxford comma.",
          recommendation: 'Rewrite or repunctuate the list with the smallest change that makes the intended grouping unambiguous while preserving meaning.',
          reporting:
            'Report only when the supplied description supports two concrete interpretations. Fixed expressions, names, combined concepts, natural task phrases, and clear serial lists are not issues.',
          evidence_required: ['ambiguous_span', 'first_possible_reading', 'second_possible_reading'],
        },
        {
          id: 'description-uses-icons-or-images',
          group: 'Description formatting',
          label: 'Description uses icons or images',
          severity: 'Medium',
          condition: 'The description contains icons, images, or image-like decorative content.',
          recommendation: 'Use plain text only in the description.',
        },
        {
          id: 'description-special-formatting',
          group: 'Description formatting',
          label: 'Description uses special formatting',
          severity: 'Medium',
          condition: 'The description contains bold, italics, bullets, or other special formatting.',
          recommendation: 'Keep the description as plain text in a single paragraph.',
        },
        {
          id: 'description-capitalization',
          group: 'Description formatting',
          label: 'Description capitalization issue',
          severity: 'Low',
          condition: 'The first word of the description is not capitalized when it should be.',
          recommendation: 'Capitalize the first word of the description and any proper nouns.',
        },
        {
          id: 'description-list-separators',
          group: 'Description formatting',
          label: 'Description list separators issue',
          severity: 'Low',
          condition: 'A list-style description does not use commas to separate listed items or phrases.',
          recommendation: 'Use commas to separate listed items or phrases.',
        },
        {
          id: 'enhancement-label-not-needed',
          group: 'Enhancement label',
          label: 'Enhancement label is not needed',
          severity: 'Medium',
          condition: 'A doormat uses an enhancement/status label such as New or Closed when there is no recent change or temporary status to justify it.',
          recommendation: 'Remove the label unless it identifies a recent change or valid temporary status.',
          reporting:
            'Do not report this issue merely because the same lifecycle/status information appears in the destination title, H1, or destination context. A label may be useful when it exposes destination status before the user follows the link.',
        },
        {
          id: 'enhancement-label-wrong-type',
          group: 'Enhancement label',
          label: 'Enhancement label type is wrong',
          severity: 'Medium',
          condition: 'A doormat uses the wrong enhancement label type for the status, such as an info label where a danger label is needed.',
          recommendation: 'Use the correct label type for the actual status, such as New for recent additions or Closed for ended programs.',
        },
      ],
      contractInstruction: 'This compact runtime contract is authoritative. Report only allowed_issue_categories. Complete the required per-doormat classification fields before reporting issues.',
      contractHeading: '## Compact model-owned issue contract',
      outputSchemaHeading: '## Required output schema',
      issueOwnershipHeading: '## Runtime issue ownership',
      issueOwnershipInstruction:
        'These issues are calculated locally. Do not return them in section_issues or doormat issues: {{issueIds}}. Continue returning all required classifications and assessments used to derive them.',
      reportLanguageHeading: '## Report language',
      reportLanguageInstruction:
        'Return model-authored issue descriptions, evidence, recommendations, classification reasons, and assessment explanations in English. The Canadian French report is created and stored separately.',
      jsonOnlyInstructions: [
        '## Required JSON response',
        'Return one valid JSON object and nothing else.',
        'The first non-whitespace character must be { and the last non-whitespace character must be }.',
        'Do not return Markdown, code fences, comments, explanations, or a schema description.',
        'Use double-quoted JSON strings and no trailing commas.',
        'Root keys required: section_issues and doormats.',
        'Return section_issues: [] when there are no section-level issues.',
        'Return exactly one doormats[] object for each input doormat index, even when that doormat has no issues.',
        'Return issues: [] on a doormat when no model-owned issues apply to that doormat.',
      ],
    },
  },
} satisfies Record<ProblemsPromptKey, PromptConfig>;
