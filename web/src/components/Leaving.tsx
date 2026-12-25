// The way to another page, held while a box saves what it holds (P-401): the gate that every
// move of the app goes through, and what a box says while its page waits.

import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BrowserRouter,
  UNSAFE_NavigationContext as NavigationContext,
  type Navigator,
  type To,
  useLocation,
} from "react-router";
import { askFirst, asksFirst, type Box, leaveFor, leaveNow, waiting } from "../lib/leaving";

/** How long a page waits for an answer before it says that there is none yet. */
const NO_ANSWER_AFTER = 4_000;

/** The place of the page in the browser's history, as the router keeps it. */
function placeInHistory(): number | null {
  const place = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof place === "number" ? place : null;
}

/**
 * Hold each move to another page while a box is asked: a link, a page that goes on by itself,
 * and Back and Forward. A move within the page, as a filter in its address, is not held. The
 * router has a means of its own to hold a move, but only for an app whose pages it loads.
 */
function LeaveGate({ children }: { children: ReactNode }) {
  const given = useContext(NavigationContext);
  const location = useLocation();
  const gated = useMemo(() => {
    const { navigator } = given;
    const through =
      (move: Navigator["push"]): Navigator["push"] =>
      (to: To, state, options) => {
        const go = () => move(to, state, options);
        const { pathname } = new URL(navigator.createHref(to), window.location.href);
        if (pathname === window.location.pathname) go();
        else void leaveFor(go);
      };
    const held: Navigator = Object.assign(Object.create(navigator), {
      push: through(navigator.push),
      replace: through(navigator.replace),
    });
    return { ...given, navigator: held };
  }, [given]);

  // Where the page on show stands. Back changes the address before anybody is told.
  const here = useRef({ path: "", place: null as number | null });
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again at each move.
  useLayoutEffect(() => {
    here.current = { path: window.location.pathname, place: placeInHistory() };
  }, [location]);
  // Before the router hears of the move: of the listeners of a window the first to come is the
  // first to be told, and the effects of a part run before those of the one around it.
  useLayoutEffect(() => {
    // Told once the browser is back at the page on show; and whether the next move is let go.
    let returned: (() => void) | null = null;
    let through = false;
    const moved = (event: PopStateEvent) => {
      if (returned) {
        event.stopImmediatePropagation();
        returned();
        returned = null;
        return;
      }
      if (through) {
        through = false;
        return;
      }
      const { path, place } = here.current;
      const next = placeInHistory();
      if (!asksFirst() || window.location.pathname === path) return;
      if (next === null || place === null || next === place) return;
      event.stopImmediatePropagation();
      const back = new Promise<void>((done) => {
        returned = done;
      });
      window.history.go(place - next);
      void leaveFor(() => {
        void back.then(() => {
          through = true;
          window.history.go(next - place);
        });
      });
    };
    window.addEventListener("popstate", moved, { capture: true });
    return () => window.removeEventListener("popstate", moved, { capture: true });
  }, []);

  return <NavigationContext.Provider value={gated}>{children}</NavigationContext.Provider>;
}

/** The router of the app: its pages, behind the gate. */
export function PageRouter({ basename, children }: { basename: string; children: ReactNode }) {
  return (
    <BrowserRouter basename={basename}>
      <LeaveGate>{children}</LeaveGate>
    </BrowserRouter>
  );
}

/**
 * Ask a box before its page goes, while `asked`. Where the page stays for it, `stayed` puts
 * the keyboard in it.
 */
export function useAskedFirst(asked: boolean, box: Box, stayed: () => void): void {
  const settle = useEffectEvent(box.settle);
  const unsaved = useEffectEvent(box.unsaved);
  const stays = useEffectEvent(stayed);
  const name = useEffectEvent(box.name);
  const { form } = box;
  const where = useEffectEvent(() => form?.() ?? null);
  const isForm = form !== undefined;
  useEffect(() => {
    if (!asked) return;
    return askFirst({
      name: () => name(),
      ...(isForm ? { form: () => where() } : {}),
      settle: () => settle(),
      unsaved: () => unsaved(),
    });
  }, [asked, isForm]);
  const held = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get);
  const here = asked && held?.stayed === true;
  useEffect(() => {
    if (here) stays();
  }, [here]);
}

/** What stands at a box while the way to another page waits for it. */
export function PageWaits({ asked }: { asked: boolean }) {
  const held = useSyncExternalStore(waiting.subscribe, waiting.get, waiting.get);
  const asking = asked && held !== null && !held.stayed;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const timer = window.setTimeout(() => setLate(true), NO_ANSWER_AFTER);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [asking]);
  const stayed = asked && held?.stayed === true;
  return (
    <span className="page-waits" role="status" aria-live="polite" data-testid="page-waits">
      {asking && !late && "Saving…"}
      {asking && late && "The server has not answered yet. The value may not be saved."}
      {stayed && "This page stays open, as the value is not saved."}
      {(stayed || (asking && late)) && (
        <>
          {" "}
          <button type="button" onClick={leaveNow}>
            {stayed ? "Leave without saving" : "Leave now"}
          </button>
        </>
      )}
    </span>
  );
}
