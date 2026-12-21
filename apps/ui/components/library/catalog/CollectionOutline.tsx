import {
  BookOpen,
  BookOpenCheck,
  BookOpenText,
  BriefcaseBusiness,
  CalendarClock,
  Clapperboard,
  ClipboardList,
  CloudSunRain,
  Coffee,
  ContactRound,
  CreditCard,
  FilePenLine,
  FileSearch,
  FileSymlink,
  Hand,
  Handshake,
  House,
  HousePlus,
  IdCard,
  Landmark,
  MailOpen,
  MailPlus,
  Map as MapIcon,
  MapPinned,
  MessagesSquare,
  PillBottle,
  ReceiptText,
  Scale,
  School,
  Trash2,
  UsersRound,
  Volleyball,
  Wrench,
  type LucideIcon,
} from "lucide-react";

// Stable public cover slugs are independent of the translated title and catalog order.
const icons = new Map<string, LucideIcon>([
  ["dilum-nl-kennismaken", MessagesSquare],
  ["dilum-nl-afspraak", CalendarClock],
  ["dilum-nl-register", MailOpen],
  ["dilum-nl-cafe", Coffee],
  ["dilum-nl-recept", ClipboardList],
  ["dilum-nl-menu", BookOpenText],
  ["dilum-nl-buren", HousePlus],
  ["dilum-nl-grenzen", Hand],
  ["dilum-nl-betalen", CreditCard],
  ["dilum-nl-rekening", ReceiptText],
  ["dilum-nl-toeslagen", MailPlus],
  ["dilum-nl-verwijzing", FileSymlink],
  ["dilum-nl-knm-1", BriefcaseBusiness],
  ["dilum-nl-knm-2", Handshake],
  ["dilum-nl-knm-3", House],
  ["dilum-nl-knm-4", PillBottle],
  ["dilum-nl-knm-5", MapIcon],
  ["dilum-nl-knm-6", IdCard],
  ["dilum-nl-knm-7", Scale],
  ["dilum-nl-knm-8", School],
  ["dilum-nl-cursus", BookOpen],
  ["dilum-nl-ouders", UsersRound],
  ["dilum-nl-studie", BookOpenCheck],
  ["dilum-nl-gemeente", Landmark],
  ["dilum-nl-debat", MessagesSquare],
  ["dilum-nl-route", MapPinned],
  ["dilum-nl-weer", CloudSunRain],
  ["dilum-nl-sport", Volleyball],
  ["dilum-nl-cultuur", Clapperboard],
  ["dilum-nl-sollicitatie", ContactRound],
  ["dilum-nl-vacature", FileSearch],
  ["dilum-nl-contract", FilePenLine],
  ["dilum-nl-huren", House],
  ["dilum-nl-afval", Trash2],
  ["dilum-nl-reparatie", Wrench],
]);

// Simplify the silhouettes of the covers for the small, unfilled list treatment.
const paths = new Map<string, string>([
  ["dilum-nl-supermarkt", "M2 9h3l3.3 13a2 2 0 0 0 2 1.5H26 M6 13h24l-3 7H8 M9 13l1-8c.5-3 6-2 5.5 1L14 13 M10.5 7l2-1 M17 13V8l3-3 3 3v5 M17 8h6 M24 13q3-6 5 0 M13 16l.5 1.5 M19 16v1.5 M25 16l-.5 1.5 M14 27a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M26 27a2 2 0 1 1-4 0 2 2 0 1 1 4 0"],
  ["dilum-nl-trein", "M6 22V10Q6 4 12 4h8q6 0 6 6v12q0 3-3 3H9q-3 0-3-3Z M6 15h20M6 9h20M10 20h2m8 0h2M11 25l-4 4m14-4 4 4M10 28h12"],
  ["dilum-nl-huisarts", "M15 9H6q-3 0-3 3v11q0 3 3 3h12M8 9V7q0-2 2-2h3q2 0 2 2v2M8 17h6m-3-3v6M20 5l4 4-2 4q0 4 4 7l3-1 1 5q-5 5-11-6t1-13Z"],
  ["dilum-nl-apotheek", "M4 15v12h24V15M11 9H6l-4 6h28l-4-6h-5M11 14V4h10v10M14 9h4m-2-2v4M7 19h8v5H7zM20 27v-8h5v8"],
  ["dilum-nl-vertraging", "M16 8H8Q3 8 3 14v10h24v-6 M3 17h16M11 8v9M7 21h2m-5 6h24 M30 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0M24 6v3l3 1.5"],
  ["dilum-nl-kleding", "M11 6 3 10l3 7 4-2v13h13V15l4 2 3-7-8-4-6 6-5-6ZM11 6h11M16 6V5c0-1.6 3-1 2-3s-4-1-4 .5M16 12v16M19 18h2"],
  ["dilum-nl-ruilen", "M6 9A12 12 0 0 1 25 7l2 2m0-5v5h-5M26 23A12 12 0 0 1 7 25l-2-2m0 5v-5h5M9 13l7-3 7 3v7l-7 3-7-3ZM9 13l7 3 7-3M16 16v7"],
  ["dilum-nl-digid", "M20 9V6q0-3-3-3H8Q5 3 5 6v20q0 3 3 3h10M11 25h2M21 10q3 2 8 3 0 11-8 15-8-4-8-15 5-1 8-3ZM18 19l2 2 4-5"],
  ["dilum-nl-familie", "M3 5h26v22H3z M6 23q3-8 8-4m4 0q5-4 8 4M13 13a3 3 0 1 1-6 0 3 3 0 1 1 6 0M25 13a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 24q4-6 8 0"],
]);

export function CollectionOutline({ slug }: { slug?: string }) {
  const path = slug && paths.get(slug);
  if (path) return (
    <svg aria-hidden="true" width="26" height="26" viewBox="0 0 32 32" stroke="currentColor"
      fill="none" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
  const Icon = (slug && icons.get(slug)) || BookOpen;
  return <Icon size={24} strokeWidth={1.55} aria-hidden />;
}
