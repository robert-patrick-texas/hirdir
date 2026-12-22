# Words

This page holds the words that hirdir shows a person: its pages, the server's messages and
the command line (P-290). Write each new or changed text by it. `scripts/words.py` finds
the words to leave out and the sentences over their limit, and `make check` fails on a hit.

## Rules

- Put the point first.
- Use the active voice: name who does what.
- Say one idea in a sentence. An instruction has 20 words at most; a description, 25.
- Give a title one word where one word says it: Items, Contracts, Renewals.
- Write a notice as a phrase: "Record changed."
- Make a button a verb, or a verb and its object: Save, Retire, Add contact.
- Give each word one meaning, and each meaning one word (the list below).
- Name the thing the person works with. Leave out an internal reference, such as a
  decision's number (P-290): explain it, or drop it.
- Never let a colour say a thing alone: the words say it too (P-387).

## Forms

| Form | Shape | Example |
|---|---|---|
| A refusal | Not saved: *reason*. *Next step*. | Not saved: someone else changed it first. Reload, then try again. |
| A press not sent | Not sent: *reason*. *Next step*. | Not sent: record still loading. Check it, then try again. |
| A field's error | What the field takes, as a phrase | required; a whole number from 1; one of active, retired |
| A confirmation | A question that names the act and the record; the button says the verb again | Retire SW-1? with Retire and Cancel |
| A change done | The kind of record, then the verb | Contract saved. |
| An empty list | No, then the records | No item in view. |
| A count | The number, then the noun | 1 item; 3 items |
| Work under way | The verb, then … | Loading…, Counting…, Saving… |
| A busy server | Busy, then when to try again | Server busy. Try again in 6 seconds. |

A warning is orange and an error red, as P-387 says.

## One word for each meaning

| Use | For | Not |
|---|---|---|
| Retire | Take a record out of use. It stays, and can be brought back. | deactivate, decommission, disable (a record) |
| Bring back | Undo a retirement. | restore, reactivate, unretire |
| Archive, Archived | Archive a record: hide it from the default views; its history stays. An item's state Archived says it has left the team's hands. | hide |
| Released | An item's state: it has left the team's hands. | handed off |
| Delete | Remove a record or a file for good. Every deletion is audited. | erase, purge, destroy |
| Remove | Take a link, a member or a value off a record. The record stays. | delete (a link), detach, unlink |
| Draft | A record not yet in force, left out of the default views. | pending, planned (a record) |
| Save | Store the changes of a form. | submit, update |
| Preview | Show what an import or a bulk edit would do, and change nothing. | dry run, validate, test |
| Apply | Carry out an import or a bulk edit after its preview. | commit, execute, run |
| Reload | Read the record again from the server. | refresh |
| Show | Add records to a list: Show drafts, Show retired. | include, display |
| Choose | Take a value from a list. | pick |
| Select | Mark a row or a box. | tick, check |
| Clear | Take the mark off a row or a box. | untick, uncheck, deselect |
| Press | Act on a button. | click, hit, tap |
| Type | Put text into a field. | enter, input, key in |
| Sign in, Sign out | Begin and end a session. | log in, login, log out |
| Access code | What a person types to sign in. | password, passcode, PIN |
| User | An account that signs in or holds tokens. | login, member (an account) |
| Contact | A person or a shared mailbox to reach. | person (a record) |
| Item | One thing in the inventory. | asset, equipment |
| Required | A field that must be filled. | mandatory, must not be blank |
| Not valid | A value the rules refuse. | not acceptable, illegal, invalid |
| Theme | The look of the pages: Light, Dark, Texas. | skin, style, colour scheme, mode |
| Match system | The theme that follows the device's light or dark. | auto, default, system theme |
| Now | At this moment. | currently, at this time, meanwhile |
| Busy | The server takes no more work for a moment. | unavailable, overloaded |

## Words to leave out

please, successfully, simply, just, kindly, oops; "are you sure" (say what happens);
meanwhile, currently, at this time (now); in order to (to); utilize (use); ensure
(make sure); via (by, through); prior to (before); subsequently (then); in the event
that (if); due to the fact that (because); a number of (some); therefore, thus (so);
obtain (get); commence (start); terminate (end); approximately (about); erase (delete);
tick (select); untick (clear).
`scripts/words.py` holds the same list.

## What never changes

- The owner's words of P-387, word for word, and every label or notice that a decision
  quotes as the owner's choice. `scripts/words.py` keeps them in its list `KEEP`.
- Field names, API names and routes, and the columns of the files.
- The values of a fixed choice as the API sends them (`active`, `retired`), and the
  names of lifecycle states (Production, Spare, Released, Archived).
- Command and option names, and HIDs.
- Product names: hirdir, vakr, sunstone, netops-contract.

## Shared texts

A text that three files or more show is said once:

- the pages: `web/src/lib/words.ts`;
- the server's refusals: `src/hirdir/domain/errors.py`, beside `Invalid`.
