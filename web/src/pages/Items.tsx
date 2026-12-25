import { useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { BulkEdit } from "../components/BulkEdit";
import { CoverItems } from "../components/Coverage";
import { useGoToMade } from "../components/Created";
import { GroupsNamed } from "../components/GroupsNamed";
import { DataGrid, type GridAction } from "../components/grid/DataGrid";
import { itemColumns, itemIsDimmed, MAJOR_ITEMS } from "../components/grid/itemColumns";
import { madeLink, NewItem } from "../components/NewItem";
import { Notice, Problem } from "../components/Problem";
import { useDeletedNote, useTickedRemoval } from "../components/Removal";
import { UnderWay } from "../components/UnderWay";
import { ITEM_MAC_FIELD, ITEM_QUICK_FIELDS } from "../lib/filter";
import { queryBody } from "../lib/gridQuery";
import { useTitle } from "../lib/hooks";
import { stateNames } from "../lib/lifecycle";
import { useChoices, useRules } from "../lib/lists";
import { allows } from "../lib/roles";
import { groupWords, sameWords } from "../lib/stacks";
import type { Chosen, GridView } from "../lib/transfer";
import { LOADING, SHOW_ARCHIVED, SHOW_DRAFTS } from "../lib/words";

type Item = Schemas["ItemOut"];

/** The rows something is to be done with, as they were chosen when its form was opened. */
interface Rows {
  rows: Chosen;
  view: GridView;
  turn: number;
}

/**
 * Items: the main grid, the filter box, and the form for a new item. The grid leaves
 * minor items out until Show minor items is turned on. The rows ticked are edited
 * in bulk, or put under a contract, in one request.
 */
export function Items() {
  useTitle("Items");
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const location = useLocation();
  const [params] = useSearchParams();
  const startFilter = params.get("filter");
  // A link to particular items asks for the minor items among them too.
  const withMinor = params.get("minor") === "1";
  // A link to items that a list leaves out, as a report's of archived ones, asks for them.
  const withArchived = params.get("archived") === "1";
  const withDrafts = params.get("drafts") === "1";
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState<Rows | null>(null);
  const [cover, setCover] = useState<Rows | null>(null);
  const [turns, setTurns] = useState(0);
  const [reloads, setReloads] = useState(0);
  const [done, setDone] = useState("");
  const [made, setMade] = useState<Item | null>(null); // By add another like it (P-192).
  // 0.9.6: the words the list looks for in the names of groups, as it last asked (P-220).
  const [words, setWords] = useState<readonly string[]>([]);
  const mayChange = allows(user.role, "inventory");
  const choices = useChoices();
  const rules = useRules();
  const ready = !choices.loading && !rules.loading;
  const states = useMemo(() => stateNames(rules.data ?? []), [rules.data]);
  const columns = useMemo(() => itemColumns(choices.data, states), [choices.data, states]);
  // 0.9.7: the rows ticked retired, and deleted by an Admin (P-227, P-228).
  const removal = useTickedRemoval<Item>("item");
  // What a deletion on an item's page said, as it came back to the list.
  const deletedNote = useDeletedNote();
  const reloadKey = reloads + removal.turn;
  const actions: GridAction<Item>[] = [
    ...removal.actions,
    {
      label: "Cover with a contract",
      run: (rows, view) => {
        setAdding(false);
        setBulk(null);
        setDone("");
        setCover({ rows, view, turn: turns });
        setTurns((turn) => turn + 1);
      },
    },
  ];

  return (
    <>
      <div className="list-head">
        <h1>Items</h1>
        <GroupsNamed words={words} />
      </div>
      <Problem error={choices.error ?? rules.error} />
      <Notice text={done} {...(made && done === "Created" ? { link: madeLink(made) } : {})} />
      <Notice text={deletedNote} />
      {removal.shown}
      {adding && (
        <NewItem
          states={states}
          onCancel={() => setAdding(false)}
          onCreated={(item) => {
            const { to, text } = madeLink(item);
            goToMade("Item", text, to);
          }}
          onAnother={(item) => {
            setMade(item);
            setDone("Created");
            setReloads((count) => count + 1);
          }}
        />
      )}
      {bulk && (
        <BulkEdit
          key={bulk.turn}
          rows={bulk.rows}
          view={bulk.view}
          states={states}
          choices={choices.data}
          onApplied={() => setReloads((count) => count + 1)}
          onClose={() => setBulk(null)}
        />
      )}
      {cover && (
        <CoverItems
          key={cover.turn}
          rows={cover.rows}
          view={cover.view}
          onCovered={(text) => {
            setCover(null);
            setDone(text);
            setReloads((count) => count + 1);
          }}
          onClose={() => setCover(null)}
        />
      )}
      {!ready && <UnderWay words={LOADING} />}
      {ready && (
        <DataGrid<Item>
          // Made anew on every visit, the same address asked again among them: Find an
          // item with the words it found before puts them back in the grid's box (P-187).
          key={`${location.key} ${startFilter ?? ""} ${withMinor} ${withArchived} ${withDrafts}`}
          id="items"
          noun={["item", "items"]}
          entity="items"
          reloadKey={reloadKey}
          tickAfter={{ reload: reloadKey, ids: removal.keep }}
          {...(mayChange
            ? {
                onBulkEdit: (rows: Chosen, view: GridView) => {
                  setAdding(false);
                  setCover(null);
                  setBulk({ rows, view, turn: turns });
                  setTurns((turn) => turn + 1);
                },
                actions,
              }
            : {})}
          columns={columns}
          load={(request, signal) => {
            // The first rows of what is asked: the words it holds for the groups' names.
            if (request.offset === 0) {
              const asked = groupWords(request.filter);
              setWords((was) => (sameWords(was, asked) ? was : asked));
            }
            return api.request("post", "/api/v1/items/query", { body: queryBody(request), signal });
          }}
          rowId={(item) => item.hid}
          rowLink={(item) => `/items/${encodeURIComponent(item.hid)}`}
          dimmed={itemIsDimmed}
          shortFilter="lifecycle_state:in:Test,Prod hostname:prefix:site2-"
          quickFields={ITEM_QUICK_FIELDS}
          quickMac={ITEM_MAC_FIELD}
          startFilter={startFilter}
          startSwitches={
            withArchived || withDrafts
              ? {
                  ...(withArchived ? { archived: true } : {}),
                  ...(withDrafts ? { drafts: true } : {}),
                }
              : null
          }
          switches={{ archived: SHOW_ARCHIVED, drafts: SHOW_DRAFTS }}
          minor={{ label: "Show minor items", without: MAJOR_ITEMS, start: withMinor }}
        >
          {mayChange && !adding && (
            <button type="button" className="t-primary" onClick={() => setAdding(true)}>
              New item
            </button>
          )}
        </DataGrid>
      )}
    </>
  );
}
