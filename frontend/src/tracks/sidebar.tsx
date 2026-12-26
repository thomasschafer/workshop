import { useConnection } from "../hooks/useConnection";
import { learning } from "../learning/sync";
import { useHomeBeside } from "./homeState";
import { ScreenIcon, type ScreenIconName, TrackIcon } from "./icons";
import { pathOf, type Route } from "./routes";
import type { Destination, TrackId } from "./types";

/** The screens besides the tracks, below them. */
const SCREENS: readonly { route: Route; name: string; icon: ScreenIconName }[] = [
  { route: { screen: "goals", goal: null }, name: "Goals", icon: "goals" },
  { route: { screen: "mistakes" }, name: "Mistakes", icon: "mistakes" },
  { route: { screen: "author" }, name: "Author", icon: "author" },
  { route: { screen: "pack" }, name: "Packs", icon: "pack" },
];

/** The track a screen is in, if the device knows, to mark in the sidebar. */
export function trackOf(route: Route): TrackId | null {
  const deck = learning().deck;
  switch (route.screen) {
    case "advent-of-code":
    case "coding":
    case "rounds":
      return route.screen;
    case "design":
      return "system-design";
    case "practice":
      return route.track;
    case "lesson":
      return deck?.lessons?.find((lesson) => lesson.key === route.item)?.track ?? null;
    case "lab":
      return deck?.labs?.find((lab) => lab.key === route.item)?.track ?? null;
    case "chess-today":
    case "chess-puzzles":
      return deck?.chess_mixes?.find((mix) => mix.key === route.item)?.track ?? null;
    case "chess-play":
      return deck?.chess_plays?.find((play) => play.key === route.item)?.track ?? null;
    case "chess-play-on":
      return route.returnTrack;
    case "home":
    case "mistakes":
    case "goals":
    case "author":
    case "pack":
      return null;
  }
}

/** The start of a track's summary, if it's a count, such as "3 due" from "3 due · 9 new". */
export function countOf(summary: string): string | null {
  const [first = ""] = summary.split(" · ");
  return /^\d/.test(first) ? first : null;
}

/**
 * Every track and screen, a click away, down the side of a wide screen, with the week's practice
 * so far. `narrow` shows only the icons, to leave the room to the code.
 */
export function Sidebar({
  route,
  narrow,
  onGo,
  onOpen,
}: {
  route: Route;
  narrow: boolean;
  onGo: (destination: Destination) => void;
  onOpen: (route: Route) => void;
}) {
  const path = pathOf(route);
  const home = useHomeBeside(path);
  const online = useConnection();
  const track = trackOf(route);
  const week = home?.week ?? null;
  return (
    <nav class={`sidebar ${narrow ? "narrow" : ""}`} aria-label="Workshop">
      <SidebarLink
        name="Home"
        icon={<ScreenIcon icon="home" />}
        current={route.screen === "home"}
        narrow={narrow}
        onClick={() => onOpen({ screen: "home" })}
      />
      {home && home.tracks.length > 0 ? (
        <>
          <h2 class="sidebar-heading">Tracks</h2>
          <ul>
            {home.tracks.map((t) => (
              <li key={t.id}>
                <SidebarLink
                  name={t.name}
                  icon={<TrackIcon icon={t.icon} />}
                  detail={countOf(t.summary)}
                  about={t.summary}
                  current={t.id === track}
                  narrow={narrow}
                  onClick={() => onGo(t.destination)}
                />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2 class="sidebar-heading">Progress</h2>
      <ul>
        {SCREENS.map((screen) => (
          <li key={screen.name}>
            <SidebarLink
              name={screen.name}
              icon={<ScreenIcon icon={screen.icon} />}
              current={route.screen === screen.route.screen}
              narrow={narrow}
              onClick={() => onOpen(screen.route)}
            />
          </li>
        ))}
      </ul>
      <div class="sidebar-foot">
        {online ? null : (
          <p class="sidebar-offline" role="status">
            Offline
          </p>
        )}
        {week ? (
          <div class="sidebar-week" title={`${week.minutes} of ${week.target} minutes this week`}>
            <span class="sidebar-week-label">
              <span>This week</span>
              <span>
                {week.minutes} / {week.target} min
              </span>
            </span>
            <meter
              class="meter"
              aria-label="This week's practice"
              min={0}
              max={1}
              value={week.target > 0 ? Math.min(1, week.minutes / week.target) : 1}
            />
          </div>
        ) : null}
      </div>
    </nav>
  );
}

function SidebarLink({
  name,
  icon,
  detail = null,
  about,
  current,
  narrow,
  onClick,
}: {
  name: string;
  icon: preact.JSX.Element;
  /** A few words after the name, such as how many are due. */
  detail?: string | null;
  /** More about it, on hovering. */
  about?: string;
  current: boolean;
  narrow: boolean;
  onClick: () => void;
}) {
  const title = [narrow ? name : null, about].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      class="sidebar-link"
      aria-label={narrow ? name : undefined}
      aria-current={current ? "page" : undefined}
      title={title || undefined}
      onClick={onClick}
    >
      {icon}
      <span class="sidebar-name">{name}</span>
      {detail ? <span class="sidebar-detail">{detail}</span> : null}
    </button>
  );
}
