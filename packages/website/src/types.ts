/** Plain data that crosses from the page to Node. Everything in it is untrusted text about the site. */

/** x, y, width, height in CSS px. */
export type Box = [number, number, number, number];

export interface PageText {
  /** Structural path; the same element keeps the same key between snapshots of one page. */
  k: string;
  t: string;
  /** Document coordinates. */
  r: Box;
  fs: number; fw: number; color: string; bg: string; tag: string; role: string;
  /** Path of the live region or <output> this text sits in, or ''. */
  live: string;
  /** Heading level, 0 for anything else. */
  level: number;
  /** The text is a form field's current value. */
  field?: boolean;
  /** Belongs to an operable control (its label or face). */
  ofControl?: boolean;
}

export interface FormFacts { method: string; action: string; hasPassword: boolean; fields: string[]; fieldTypes: string[] }

export interface PageControl {
  k: string;
  /** Selectors that match only this element, best first. */
  sels: string[];
  role: string; name: string; tag: string; type: string; value: string;
  checked: boolean | null; pressed: boolean | null; selected: boolean | null; expanded: boolean | null; disabled: boolean;
  r: Box;
  /** Key of the parent that holds the control and its peers. */
  parent: string;
  /** Nearest form, fieldset or section, for deciding which inputs belong together. */
  scope: string;
  label: string;
  placeholder: string; min: string; max: string; step: string; pattern: string; inputName: string; autocomplete: string; list: string[];
  options: { value: string; label: string }[];
  form: FormFacts | null;
  href: string; download: boolean; keys: string;
  /** See ControlFacts in policy.ts. */
  hints: string; perRecord: boolean;
  /** Class tokens, used only to tell a group of chips from unrelated buttons. */
  cls: string;
}

export interface GroupItem {
  k: string; t: string; name: string;
  /** Everything visual about the item's state in one string; equal strings look the same. */
  sig: string;
  /** How strongly the item stands out: contrast, colour, opacity, disabled or struck through. */
  emph: number;
  flags: { disabled: boolean; checked: boolean; dim: boolean; struck: boolean; interactive: boolean };
  cls: string;
  r: Box;
  row?: number; col?: number;
}

/** Three or more alike things: a list, a row of chips, the cells of a table. */
export interface ItemGroup {
  key: string; container: string; sel: string; kind: 'list' | 'matrix';
  label: string; labelFrom: '' | 'aria' | 'legend' | 'caption' | 'heading' | 'label';
  /** id, class and test-id words of the container and items: weak hints for what the items are called. */
  hints: string[];
  rows: number; cols: number; rowLabels: string[]; colLabels: string[];
  items: GroupItem[];
}

export interface Snapshot {
  url: string; title: string;
  vw: number; vh: number; sx: number; sy: number; docW: number; docH: number;
  texts: PageText[]; controls: PageControl[]; groups: ItemGroup[];
  canvases: { k: string; sel: string; r: Box }[];
  dialogs: string[];
  /** The scan stopped early because the page is very large. */
  truncated: boolean;
}

export interface PageModel {
  url: string; title: string; lang: string; description: string; siteName: string; ogTitle: string; appName: string;
  structured: { type: string; name: string; description: string }[];
  hasViewportMeta: boolean; layoutWidth: number; scrollWidth: number;
  /** `nav`: in the navigation or header. `landmark`: that, or in the page's own footer. `record`: among entries of a list or table. `button`: wraps one or looks like one. */
  links: { url: string; text: string; nav: boolean; landmark?: boolean; record?: boolean; button?: boolean }[];
  fonts: { family: string; share: number }[];
  colors: { color: string; share: number; use: 'background' | 'text' | 'accent' }[];
  roles: Record<string, number>;
  /** Keys the page itself documents, from <kbd>, aria-keyshortcuts or "press X". */
  keys: { key: string; hint: string }[];
  hover: { sel: string; name: string; reveals: string }[];
  media: { videos: number; playing: number; canvases: number; animatedImages: number; iframes: number; /** Pictures big enough to be content. */ images?: number };
  passwordFields: number; textLength: number; challengeFrame: boolean;
}

export interface Activity { mutations: number; finite: number; infinite: number; sx: number; sy: number; playing: number }
export interface TrackedBox { id: string; box: Box | null; text: string }
