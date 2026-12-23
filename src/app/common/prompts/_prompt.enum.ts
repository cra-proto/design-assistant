import { marker } from '@colsen1991/ngx-translate-extract-marker';

export interface PromptConfig<TPipeline = unknown> {
  role: RoleKey; // Shared
  task: string | { sections: { key: string; label: string; content: string }[] }; // Unique task
  rubric: RubricKey[]; // Shared
  output: OutputKey; // Shared
  jsonSchema?: string; // Unique schema
  examples?: string; // reference to example set for additional prompt set-up
  available?: boolean; // Hides prompt in prod if not ready
  pipeline?: TPipeline; // Optional workflow-specific prompt configuration
}

//Shared role fragments
export enum RoleKey {
  None = 'aiPrompt.role.none',
  AlertRewrite = 'aiPrompt.role.alertRewrite',
  ContentDesigner = 'aiPrompt.role.contentDesigner',
  SeoExpert = 'aiPrompt.role.seoExpert',
  AccessibilityExpert = 'aiPrompt.role.accessibilityExpert',
  Translator = 'aiPrompt.role.translator',
  HTMLeditor = 'aiPrompt.role.htmlEditor',
}

//Shared output fragments
export enum OutputKey {
  Text = 'aiPrompt.output.text',
  Html = 'aiPrompt.output.html',
  Json = 'aiPrompt.output.json',
}

//Shared rubric fragments
export enum RubricKey {
  NoCommentary = 'aiPrompt.rubric.noCommentary',
  PreserveHtmlStructure = 'aiPrompt.rubric.preserveHtmlStructure',
  CharacterLimit = 'aiPrompt.rubric.characterLimit',
  Description = 'aiPrompt.rubric.description',
  DescriptionEN = 'aiPrompt.rubric.descriptionEN',
  DescriptionFR = 'aiPrompt.rubric.descriptionFR',
  Keywords = 'aiPrompt.rubric.keywords',
  CraTermTranslations = 'aiPrompt.rubric.craTermTranslations',
}

//Reusable instruction skill fragments
export enum SkillPromptKey {
  CanadaCaStyle = 'aiPrompt.skills.canadaCaStyle',
  LinkWriting = 'aiPrompt.skills.linkWriting',
}

//Tools task fragments
export enum ToolsPromptKey {
  Metadata = 'aiPrompt.tools.metadata',
  Description = 'aiPrompt.tools.description',
  Keywords = 'aiPrompt.tools.keywords',
  Languages = 'aiPrompt.tools.languages',
  TranslateIssueDetails = 'aiPrompt.tools.translateIssueDetails',
  LinkText = 'aiPrompt.tools.linkText',
}

//Page task fragments
export enum PagePromptKey {
  AlertRewrite = 'aiPrompt.page.alertRewrite',
  Doormats = 'aiPrompt.page.doormats',
  Headings = 'aiPrompt.page.headings',
  PlainLanguage = 'aiPrompt.page.plainLanguage',
  Tense = 'aiPrompt.page.tense',
  User = 'aiPrompt.page.userDefined',
}

//Problem task fragments
export enum ProblemsPromptKey {
  AlertsProblems = 'aiPrompt.problem.alertsProblems',
  DoormatIssues = 'aiPrompt.problem.doormatIssues',
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function markForTranslation() {
  marker('aiPrompt.alerts._title');
  marker('aiPrompt.role.none');
  marker('aiPrompt.role.alertRewrite');
  marker('aiPrompt.role.contentDesigner');
  marker('aiPrompt.role.seoExpert');
  marker('aiPrompt.role.accessibilityExpert');
  marker('aiPrompt.role.translator');
  marker('aiPrompt.role.htmlEditor');

  marker('aiPrompt.output.text');
  marker('aiPrompt.output.html');
  marker('aiPrompt.output.json');

  marker('aiPrompt.rubric.noCommentary');
  marker('aiPrompt.rubric.preserveHtmlStructure');
  marker('aiPrompt.rubric.characterLimit');
  marker('aiPrompt.rubric.description');
  marker('aiPrompt.rubric.descriptionEN');
  marker('aiPrompt.rubric.descriptionFR');
  marker('aiPrompt.rubric.keywords');
  marker('aiPrompt.rubric.craTermTranslations');

  marker('aiPrompt.skills.canadaCaStyle');
  marker('aiPrompt.skills.linkWriting');

  marker('aiPrompt.tools.metadata');
  marker('aiPrompt.tools.description');
  marker('aiPrompt.tools.keywords');
  marker('aiPrompt.tools.languages');
  marker('aiPrompt.tools.translateIssueDetails');
  marker('aiPrompt.tools.linkText');

  marker('aiPrompt.page.alertRewrite');
  marker('aiPrompt.page.alertExamples');
  marker('aiPrompt.page.doormats');
  marker('aiPrompt.page.headings');
  marker('aiPrompt.page.plainLanguage');
  marker('aiPrompt.page.tense');
  marker('aiPrompt.page.userDefined');

  marker('aiPrompt.problem.alertsProblems');
  marker('aiPrompt.problem.doormatIssues');
}
