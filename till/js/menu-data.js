// Turns the till's products into the customer menu. Used by the Admin page and the website.
// Only names, prices and units go in: never costs or stock.
const ORDER = [["restaurant", "Restaurant"], ["pub", "Pub"], ["butchery", "Butchery"]];

export function buildMenu({ categories, products }, currency) {
  const departments = ORDER.map(([id, name]) => ({
    id, name,
    categories: categories.filter((c) => c.department === id).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)).map((c) => ({
      name: c.name,
      items: products.filter((p) => p.category === c.id && p.active).sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ name: p.name, price: p.price, unit: p.unit })),
    })).filter((c) => c.items.length),
  })).filter((d) => d.categories.length);
  return { currency, departments };
}
