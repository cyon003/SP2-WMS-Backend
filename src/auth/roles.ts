export const normalizeRole = (role: string) =>
  ({ ADMINISTRATOR: "ADMIN", CUSTOMER: "SELLER" })[
    role.toUpperCase().replaceAll(" ", "_")
  ] ?? role.toUpperCase().replaceAll(" ", "_");
