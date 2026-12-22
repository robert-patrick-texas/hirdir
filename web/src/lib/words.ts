// The texts that three files or more show, each said once, in the words of
// docs/words.md (P-290).

export const LOADING = "Loading…";
export const COUNTING = "Counting…";
export const SEARCHING = "Searching…";

// The choices of a view that add records to a list.
export const SHOW_DRAFTS = "Show drafts";
export const SHOW_ARCHIVED = "Show archived";
export const SHOW_RETIRED = "Show retired";

export const DRAFTS_LEFT_OUT = "Default views leave out drafts.";
export const NO_ITEM_IN_VIEW = "No item in view.";
export const NOBODY_ASSIGNED = "Nobody assigned";
export const NOBODY_CHOSEN = "Nobody chosen";
export const NO_CONTACT_CHOSEN = "No contact chosen";
export const WHOLE_NUMBER = "A whole number.";
export const CHANGED_SINCE_PREVIEW = "Changed since the preview";
/** What was asked to be removed is gone: someone else removed it first (P-386). */
export const ALREADY_REMOVED = "Already removed.";
export const TAG_HINT = "Make the tag under Admin, then add it here.";

/** A change done: "Contract C-1 saved." */
export const saved = (what: string): string => `${what} saved.`;

/** The question before a retirement: "Retire SW-1?" */
export const retireWhat = (what: string): string => `Retire ${what}?`;

/** The question before a link or a member is taken off: "Remove SW-1 from Core?" */
export const removeFrom = (what: string, from: string): string => `Remove ${what} from ${from}?`;
