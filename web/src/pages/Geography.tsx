import { Fragment, type ReactNode, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { api, type Schemas } from "../api";
import { useAuth } from "../auth";
import { Created, useGoToMade } from "../components/Created";
import { FindPlace } from "../components/FindPlace";
import { NewPlace, PlaceDetail } from "../components/PlaceParts";
import { Notice, Problem } from "../components/Problem";
import { GeographyExport } from "../components/TableExports";
import { UnderWay } from "../components/UnderWay";
import { ItemViewForm, paramsOfView, viewOfParams } from "../components/ViewForm";
import { type Shown, useLoad, useReloadOn, useShown, useTitle } from "../lib/hooks";
import { useChoices } from "../lib/lists";
import { choiceLabel, optionLabel, RECORD_STATUSES } from "../lib/options";
import {
  countRows,
  drawnDepth,
  isLevel,
  itemsNowhere,
  LOCATION_KIND_LIST,
  levelLabel,
  placePath,
  plannedText,
  type TreeNode,
  type TreeView,
  treeQuery,
  treeRows,
} from "../lib/places";
import { allows } from "../lib/roles";
import { countText } from "../lib/summary";
import { COUNTING, LOADING } from "../lib/words";

type Choice = Schemas["ChoiceOut"];

/** The boxes of the page, by the names the server has for what they hold. */
const BOXES = ["filter"] as const;

/**
 * Geography: the regions, the sites in them and the locations within each site, as one
 * tree, each place with the items and the components at or beneath it; and one place,
 * when it is chosen, with what it has in force.
 *
 * The regions and sites are fetched at once and the inside of a site when it is opened,
 * so the page does not wait for every rack of every site. The view the counts are of,
 * a filter of the item list and the two switches, is in the address of the page.
 */
export function Geography() {
  useTitle("Geography");
  const { level, hid = "" } = useParams();
  const { user } = useAuth();
  const goToMade = useGoToMade();
  const [params, setParams] = useSearchParams();
  const view: TreeView = viewOfParams(params);
  const search = params.toString() ? `?${params.toString()}` : "";
  const mayEdit = allows(user.role, "inventory");
  // Counts the changes that the tree shows, so that it is read again after each.
  const [turn, setTurn] = useState(0);
  const [adding, setAdding] = useState(false);
  // The region that was made at the top, for a person who stays, and the page it is said on.
  const [done, setDone] = useState({ text: "", on: "" });
  // The sites whose inside is on show.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const chosen = isLevel(level) && hid !== "" ? { level, hid } : null;
  const query = treeQuery(view, { locations: false });
  const read = useLoad(`tree ${JSON.stringify(query)}`, (signal) =>
    api.request("get", "/api/v1/geography/tree", { query, signal }),
  );
  // After a change the tree is counted again, and stays on show meanwhile.
  useReloadOn(turn, read.reload);
  const tree = useShown(read, { ...view, search }, BOXES);

  /** Go on to a place just made, in the same view (P-204). */
  function openMade(
    at: "region" | "site" | "location",
    made: { hid: string; name: string },
    stayed?: (words: string) => void,
  ) {
    const kind = { region: "Region", site: "Site", location: "Location" }[at];
    goToMade(kind, made.name, `${placePath(at, made.hid)}${search}`, stayed);
  }

  function openSite(site: string, open = true) {
    setOpened((was) => {
      if (was.has(site) === open) return was;
      const next = new Set(was);
      if (open) next.add(site);
      else next.delete(site);
      return next;
    });
  }

  return (
    <div className="geography">
      <h1>Geography</h1>
      {/* 0.9.6: a place made here is said to be, with a link to it (P-204). */}
      <Created />
      <Notice text={done.on === hid ? done.text : ""} />
      <p>
        Where things are: regions, their sites, and the locations in each site. Each place shows the
        items and components at or beneath it. A chosen place shows what it has in force: its
        contacts and where deliveries go, each with the level it came from.
      </p>
      {/* 0.9.13: the three tables, each as CSV and as JSON, to be corrected and loaded back (P-287). */}
      <GeographyExport />
      <ItemViewForm
        key={view.filter}
        view={view}
        onShow={(next) => setParams(paramsOfView(next))}
        refused={tree.atBox.filter}
        label="Count the items that match"
        hint="Words, as in a host name, or a filter of the item list: field:op:value, as in tags:has:refresh-2030. Blank counts every item."
        archivedHint="Retired places, and retired and archived items"
        draftsHint="Draft places and draft items"
      />
      {adding && (
        <NewPlace
          level="region"
          onCancel={() => setAdding(false)}
          onCreated={(made) => {
            setAdding(false);
            setTurn((count) => count + 1);
            openMade("region", made, (text) => setDone({ text, on: hid }));
          }}
        />
      )}
      <div className="geography-columns">
        <section aria-labelledby="tree" className="geography-tree">
          <h2 id="tree">Regions, sites and locations</h2>
          {/* 0.9.5: a site or a location by its name, its code or its site's, above the tree (P-188). */}
          <FindPlace search={search} retired={view.includeArchived} />
          {mayEdit && !adding && (
            <p className="actions">
              <button
                type="button"
                className="t-primary"
                onClick={() => {
                  setDone({ text: "", on: "" });
                  setAdding(true);
                }}
              >
                New region
              </button>
            </p>
          )}
          <PlaceTree
            tree={tree}
            turn={turn}
            chosen={chosen?.hid ?? ""}
            opened={opened}
            onOpen={openSite}
          />
        </section>
        <div className="geography-place">
          {chosen ? (
            <PlaceDetail
              key={`${chosen.level} ${chosen.hid}`}
              level={chosen.level}
              hid={chosen.hid}
              search={search}
              mayEdit={mayEdit}
              onTreeChanged={() => {
                setDone({ text: "", on: "" });
                setTurn((count) => count + 1);
              }}
              onSite={openSite}
              onCreated={openMade}
            />
          ) : (
            <p className="muted" data-testid="no-place">
              Choose a place in the tree to see its path, its own fields and what it has in force.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

interface PlaceTreeProps {
  /** The regions and the sites, and the view they are of, with the address of it. */
  tree: Shown<Schemas["GeographyTree"], TreeView & { search: string }>;
  turn: number;
  /** The HID of the place that is chosen, or blank. */
  chosen: string;
  opened: ReadonlySet<string>;
  onOpen: (site: string, open: boolean) => void;
}

/** The tree: regions and sites at once, and the inside of each site that is opened. */
function PlaceTree({ tree, turn, chosen, opened, onOpen }: PlaceTreeProps) {
  const { data, view } = tree;
  const { search } = view;
  const choices = useChoices();
  // The regions whose inside is not on show. Every region starts open.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const rows = data ? treeRows(data.roots, closed) : [];
  // The items that are nowhere, in the grid: only a filter in the short form, or words,
  // can be added to.
  const nowhere = itemsNowhere(view);

  function toggleRegion(hid: string) {
    setClosed((was) => {
      const next = new Set(was);
      if (!next.delete(hid)) next.add(hid);
      return next;
    });
  }

  return (
    <>
      <Problem error={tree.error} />
      <Problem error={choices.error} />
      {tree.loading && !data && <UnderWay words={COUNTING} />}
      {data && (
        <div className="scroll">
          <table data-testid="geography-tree" className="tree">
            <caption className="visually-hidden">
              Regions, sites and locations, each with the items and components at or beneath it
            </caption>
            <thead>
              <tr>
                <th scope="col">Place</th>
                <th scope="col">Kind</th>
                <th scope="col" className="number">
                  Items
                </th>
                <th scope="col" className="number">
                  Components
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ node, depth, open, hasChildren }) => {
                const site = node.level === "site";
                const shown = site ? opened.has(node.hid) : open;
                return (
                  <Fragment key={node.hid}>
                    <PlaceRow
                      node={node}
                      depth={depth}
                      search={search}
                      chosen={chosen}
                      choices={choices.data}
                      toggle={
                        site || hasChildren
                          ? {
                              open: shown,
                              flip: () =>
                                site ? onOpen(node.hid, !shown) : toggleRegion(node.hid),
                            }
                          : null
                      }
                    />
                    {site && shown && (
                      <SiteInside
                        site={node}
                        depth={depth + 1}
                        view={view}
                        turn={turn}
                        search={search}
                        chosen={chosen}
                        choices={choices.data}
                      />
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No region yet.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              {countRows(data).map((row, place) => {
                const cell = place === 0 ? "tree-count tree-count-first" : "tree-count";
                return (
                  <tr key={row.key} data-row={row.key}>
                    <th scope="row" colSpan={2} className={cell}>
                      {row.key === "unplaced" && nowhere && row.count.items > 0 ? (
                        <Link to={nowhere}>{row.label}</Link>
                      ) : (
                        row.label
                      )}
                    </th>
                    <td className={`number ${cell}`} data-count="items">
                      {countText(row.count.items)}
                    </td>
                    <td className={`number ${cell}`} data-count="components">
                      {countText(row.count.component_count)}
                    </td>
                  </tr>
                );
              })}
            </tfoot>
          </table>
        </div>
      )}
      <p className="hint">
        Items counts every item, major and minor, whose location in force is at or beneath the
        place. A minor item is where the item it is in is, unless it has a location of its own.
        Components are the items that count, as in the summary. The top places, the items that are
        nowhere and those in places the view leaves out add up to the items in view.
      </p>
    </>
  );
}

interface PlaceRowProps {
  node: TreeNode;
  depth: number;
  search: string;
  chosen: string;
  choices: readonly Choice[] | undefined;
  /** For a place that may be opened: whether it is, and the way to open or close it. */
  toggle: { open: boolean; flip: () => void } | null;
}

/** One place of the tree: its name as the link to it, and what is at or beneath it. */
function PlaceRow({ node, depth, search, chosen, choices, toggle }: PlaceRowProps) {
  const kind =
    node.level === "location"
      ? choiceLabel(choices, LOCATION_KIND_LIST, node.kind) || levelLabel(node.level)
      : levelLabel(node.level);
  return (
    <tr
      data-level={node.level}
      data-path={node.path}
      data-hid={node.hid}
      className={node.record_status === "active" ? undefined : "dim"}
      aria-current={node.hid === chosen ? "true" : undefined}
    >
      <th scope="row" className={`tree-name tree-depth-${drawnDepth(depth)}`}>
        {toggle ? (
          <button
            type="button"
            className="tree-toggle"
            aria-expanded={toggle.open}
            aria-label={`${toggle.open ? "Close" : "Open"} ${node.name}`}
            onClick={toggle.flip}
          >
            {toggle.open ? "▾" : "▸"}
          </button>
        ) : (
          <span className="tree-toggle tree-leaf" aria-hidden="true" />
        )}
        <Link to={{ pathname: placePath(node.level, node.hid), search }}>{node.name}</Link>
        {node.code && <span className="muted"> {node.code}</span>}
        {node.record_status !== "active" && (
          <span className="badge t-badge t-attention">
            {optionLabel(RECORD_STATUSES, node.record_status)}
          </span>
        )}
        {node.planned > 0 && (
          <span
            className="muted tree-planned"
            data-testid="planned"
            title="Items planned for this place or a place within it, by their own plan or that of their item or group. They move in once it is in use."
          >
            {plannedText({ items: node.planned, groups: 0 })} planned
          </span>
        )}
        {node.planned_groups > 0 && (
          <span
            className="muted tree-planned"
            data-testid="planned-groups"
            title="Device groups planned for this place or a place within it, whatever the filter keeps. Their members are among the items planned, and count once."
          >
            {plannedText({ items: 0, groups: node.planned_groups })} planned
          </span>
        )}
      </th>
      <td>{kind}</td>
      <td className="number" data-count="items">
        {countText(node.items)}
      </td>
      <td className="number" data-count="components">
        {countText(node.component_count)}
      </td>
    </tr>
  );
}

interface SiteInsideProps {
  site: TreeNode;
  depth: number;
  view: TreeView;
  turn: number;
  search: string;
  chosen: string;
  choices: readonly Choice[] | undefined;
}

/**
 * The locations of one site, fetched when the site is opened: the tree asked for again
 * with the site as its root, in the same view.
 */
function SiteInside({ site, depth, view, turn, search, chosen, choices }: SiteInsideProps) {
  const query = treeQuery(view, { root: site.hid });
  const inside = useLoad(`inside ${JSON.stringify(query)}`, (signal) =>
    api.request("get", "/api/v1/geography/tree", { query, signal }),
  );
  useReloadOn(turn, inside.reload);
  const locations = inside.data?.roots[0]?.children ?? [];
  const rows = treeRows(locations, new Set(), depth);
  const note = (said: ReactNode) => (
    <tr data-inside={site.hid}>
      <td colSpan={4} className={`muted tree-name tree-depth-${drawnDepth(depth)}`}>
        {said}
      </td>
    </tr>
  );
  if (inside.error) {
    return (
      <tr data-inside={site.hid}>
        <td colSpan={4}>
          <Problem error={inside.error} />
        </td>
      </tr>
    );
  }
  // The cell stays a cell: the line in it says that the locations are being read (P-375).
  if (!inside.data) return note(<UnderWay words={LOADING} inline />);
  if (rows.length === 0) return note(`No location in ${site.name} in this view.`);
  return rows.map((row) => (
    <PlaceRow
      key={row.node.hid}
      node={row.node}
      depth={row.depth}
      search={search}
      chosen={chosen}
      choices={choices}
      toggle={null}
    />
  ));
}
