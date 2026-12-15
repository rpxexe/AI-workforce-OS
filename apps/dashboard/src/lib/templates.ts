import { EMPLOYEE_TEMPLATES, type MarketplaceCategory } from "@workforce/shared";

/** The templates of one category (or all), in the order they are written. */
export const templatesIn = (category: MarketplaceCategory | "all") =>
  category === "all" ? EMPLOYEE_TEMPLATES : EMPLOYEE_TEMPLATES.filter((t) => t.category === category);
