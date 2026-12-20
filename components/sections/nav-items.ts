/** Hoofdnavigatie — één lijst voor Header.tsx en de immersive hero-navigatie. */
export const NAV_ITEMS = [
  { href: "/#vloot", key: "vloot", icon: "car" },
  { href: "/diensten", key: "diensten", icon: "briefcase" },
  { href: "/tarieven", key: "tarieven", icon: "credit-card" },
  { href: "/dagtochten", key: "dagtochten", icon: "map-pin" },
  { href: "/partner", key: "partner", icon: "users" },
  { href: "/over-ons", key: "overOns", icon: "user" },
] as const;
