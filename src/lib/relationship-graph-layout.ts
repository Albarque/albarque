export type RelationshipMapNode = {
  id: string;
  label: string;
  localizedLabels?: Record<string, string>;
  entityType: "person" | "organization";
  color?: string;
};
export type RelationshipMapEdge = {
  id: string;
  source: string;
  target: string;
  kind: "affiliation" | "shared_source" | "organization_parent";
  label?: string;
  count?: number;
  status?: "current" | "former";
  isPrimary?: boolean;
};
export type RelationshipMapData = { nodes: RelationshipMapNode[]; edges: RelationshipMapEdge[] };
export const RELATIONSHIP_MAP_CARD_WIDTH = 232;
export const RELATIONSHIP_MAP_CARD_HEIGHT = 104;
const COLUMN = 348;
const ROW = 138;
/** A stable forest layout: each organization owns a contiguous band of members and subunits. */
export function buildRelationshipMapLayout(data: RelationshipMapData) {
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  const compare = (a: RelationshipMapNode, b: RelationshipMapNode) => a.label.localeCompare(b.label, "en", {numeric:true}) || a.id.localeCompare(b.id);
  const organizations = data.nodes.filter(n => n.entityType === "organization").sort(compare);
  const people = data.nodes.filter(n => n.entityType === "person").sort(compare);
  const parents = new Map<string, string>();
  const validEdges = data.edges.filter(edge => byId.has(edge.source) && byId.has(edge.target));
  for (const edge of validEdges) if (edge.kind === "organization_parent" && edge.source !== edge.target && byId.get(edge.source)?.entityType === "organization" && byId.get(edge.target)?.entityType === "organization") parents.set(edge.source, edge.target);
  // Tolerate malformed imported/cached graphs without hiding nodes or recursing forever.
  for (const organization of organizations) {
    const visited = new Set([organization.id]);
    let cursor = organization.id;
    while (parents.has(cursor)) {
      const parent = parents.get(cursor)!;
      if (visited.has(parent)) { parents.delete(cursor); break; }
      visited.add(parent); cursor = parent;
    }
  }
  const children = new Map<string, RelationshipMapNode[]>();
  for (const organization of organizations) {
    const parent = parents.get(organization.id);
    if (parent) children.set(parent, [...(children.get(parent) ?? []), organization]);
  }
  const depth = (id: string) => { let value = 0; while (parents.has(id)) { value++; id = parents.get(id)!; } return value; };
  const maxDepth = Math.max(0, ...organizations.map(node => depth(node.id)));
  const preferredOrganization = new Map<string, string>();
  for (const person of people) {
    const affiliations = validEdges.filter(edge => edge.kind === "affiliation" && edge.source === person.id && edge.status !== "former" && byId.get(edge.target)?.entityType === "organization")
      .sort((a,b) => Number(Boolean(b.isPrimary))-Number(Boolean(a.isPrimary)) || depth(b.target)-depth(a.target) || compare(byId.get(a.target)!,byId.get(b.target)!));
    if (affiliations[0]) preferredOrganization.set(person.id, affiliations[0].target);
  }
  const members = new Map<string, RelationshipMapNode[]>();
  for (const person of people) {
    const organization = preferredOrganization.get(person.id);
    if (organization) members.set(organization, [...(members.get(organization) ?? []), person]);
  }
  const spans = new Map<string, number>();
  function span(id: string): number {
    if (spans.has(id)) return spans.get(id)!;
    const value = Math.max(1, (members.get(id)?.length ?? 0) + (children.get(id) ?? []).reduce((total,child) => total+span(child.id),0));
    spans.set(id,value); return value;
  }
  const positions = new Map<string, {x:number;y:number}>();
  function place(id: string, start: number) {
    const units = span(id);
    positions.set(id,{x:depth(id)*COLUMN,y:(start+(units-1)/2)*ROW});
    let cursor = start;
    for (const person of members.get(id) ?? []) { positions.set(person.id,{x:(maxDepth+1)*COLUMN,y:cursor*ROW}); cursor++; }
    for (const child of children.get(id) ?? []) { place(child.id,cursor); cursor += span(child.id); }
  }
  let cursor = 0;
  for (const root of organizations.filter(node => !parents.has(node.id))) { place(root.id,cursor); cursor += span(root.id)+1; }
  const loose = people.filter(person => !preferredOrganization.has(person.id));
  loose.forEach((person,index) => positions.set(person.id,{x:(index%2)*COLUMN,y:(cursor+Math.floor(index/2))*ROW}));
  return { positions, preferredOrganization, children, validEdges };
}
/** Search highlights a saved entity and its direct connections; it never fabricates an edge. */
export function relationshipMapFocus(data: RelationshipMapData, query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  const matches = new Set(data.nodes.filter(node => [node.label,...Object.values(node.localizedLabels ?? {})].some(label => label.toLocaleLowerCase().includes(normalized))).map(node => node.id));
  const visible = new Set(matches);
  if (normalized) for (const edge of data.edges) {
    if (matches.has(edge.source)) visible.add(edge.target);
    if (matches.has(edge.target)) visible.add(edge.source);
  }
  return { matches, visible };
}
