import { landingLocations } from "./landingLocations";
function label(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}
export default function LocationLogo({ location }: { location: string }) {
  const wanted = label(location);
  const official = wanted.startsWith("saxbys")
    ? { name: "Saxbys", path: "/images/saxbys-logo.png" }
    : wanted.startsWith("ottoturkish")
      ? { name: "Otto", path: "/images/otto-logo.png" }
      : null;
  if (official)
    return (
      <img
        className="location-logo"
        src={official.path}
        alt={`${official.name} logo`}
        width={48}
        height={48}
        style={{ objectFit: "contain" }}
      />
    );
  const logo = landingLocations.find(
    (item) =>
      wanted.startsWith(label(item.name)) ||
      (label(item.name) === "rookies" && wanted === "rookies"),
  );
  if (!logo) return null;
  return (
    <svg
      className="location-logo"
      role="img"
      aria-label={`${logo.name} logo`}
      viewBox={logo.box}
      preserveAspectRatio="xMidYMid meet"
    >
      <image
        href="/images/meal-exchange-logos.png"
        width="2746"
        height="1530"
      />
    </svg>
  );
}
