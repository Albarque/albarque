"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Controls, Handle, MarkerType, Position, type Node, type Edge, type NodeProps, type ReactFlowInstance } from "@xyflow/react";
import { Building2, UserRound, Search, Scan } from "lucide-react";
import "@xyflow/react/dist/style.css";
import "./relationship-graph.css";
import { useLocale, useTranslations } from "next-intl";
import { navigateClient } from "@/lib/client-navigation";
import { contactNames } from "@/lib/contact-names";
import { buildRelationshipMapLayout, relationshipMapFocus, RELATIONSHIP_MAP_CARD_WIDTH, RELATIONSHIP_MAP_CARD_HEIGHT, type RelationshipMapData } from "@/lib/relationship-graph-layout";
import { resolveRelationshipFrameColor } from "./relationship-frame-color";
type GraphNodeData = { label:string; typeLabel:string; subtitle:string; cssColor:string; organization:boolean; muted:boolean; match:boolean };
type MapNode = Node<GraphNodeData>;
function RelationshipGraphNode({ data }: NodeProps<MapNode>) {
  const Icon = data.organization ? Building2 : UserRound;
  return <div className={`om-relationship-graph-node ${data.muted ? "is-muted" : ""} ${data.match ? "is-match" : ""}`} style={{"--relationship-color":data.cssColor} as React.CSSProperties}>
    <Handle id="target" type="target" position={Position.Right} />
    <Handle id="source" type="source" position={Position.Left} />
    <Handle id="shared-target" type="target" position={Position.Right} />
    <Handle id="shared-source" type="source" position={Position.Right} />
    <span className="om-relationship-map-icon"><Icon size={19} aria-hidden="true"/></span>
    <span className="om-relationship-map-copy"><span className="om-relationship-map-kind">{data.typeLabel}</span><strong title={data.label}>{data.label}</strong><span className="om-relationship-map-subtitle" title={data.subtitle}>{data.subtitle}</span></span>
  </div>;
}
const nodeTypes = { relationship: RelationshipGraphNode };
export function RelationshipGraphView() {
  const { relationships } = useProductTransport();
  const t = useTranslations("route.relationships.graph"), locale = useLocale(), zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const [data,setData] = useState<RelationshipMapData|null>(null), [error,setError] = useState<string|null>(null);
  const [loading,setLoading] = useState(true), [attempt,setAttempt] = useState(0);
  const [query,setQuery] = useState(""), [shared,setShared] = useState(true);
  const [positions,setPositions] = useState<Record<string,{x:number;y:number}>>({});
  const [flow,setFlow] = useState<ReactFlowInstance<MapNode>|null>(null);
  const search = useRef<HTMLInputElement>(null);
  if (useInputsChanged(attempt, t, relationships)) { setLoading(true); setError(null); }
  useEffect(() => {
    const controller = new AbortController();
    void (async() => {
      try {
        const response = await relationships.graph(controller.signal);
        const payload = (response.ok ? response.value : response.body) as never;
        if (!response.ok) throw new Error(response.error ?? t("loadError"));
        if (!controller.signal.aborted) { setData(payload); setPositions({}); }
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t("loadError")); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  },[attempt,t,relationships]);

  const displayed = useMemo(() => data ? {...data,edges:data.edges.filter(edge => shared || edge.kind !== "shared_source")} : null,[data,shared]);
  const layout = useMemo(() => displayed ? buildRelationshipMapLayout(displayed) : null,[displayed]);
  const focus = useMemo(() => displayed ? relationshipMapFocus(displayed,query) : null,[displayed,query]);
  const nodes: MapNode[] = useMemo(() => {
    if (!displayed || !layout || !focus) return [];
    const byId = new Map(displayed.nodes.map(node => [node.id,node]));
    return displayed.nodes.map(node => {
      const organization = node.entityType === "organization";
      const label = contactNames(node,locale).primary;
      const memberIds = new Set(displayed.edges.filter(edge => edge.kind === "affiliation" && edge.target === node.id && edge.status !== "former").map(edge => edge.source));
      const childCount = layout.children.get(node.id)?.length ?? 0;
      const org = byId.get(layout.preferredOrganization.get(node.id) ?? "");
      const subtitle = organization
        ? [memberIds.size ? ((ja ? `${memberIds.size} 人` : zh ? `${memberIds.size} 位成员` : `${memberIds.size} ${memberIds.size === 1 ? "person" : "people"}`)) : "",childCount ? ((ja ? `${childCount} 件の下部組織` : zh ? `${childCount} 个下属机构` : `${childCount} ${childCount === 1 ? "subunit" : "subunits"}`)) : ""].filter(Boolean).join(" · ")
        : org ? contactNames(org,locale).primary : "";
      const typeLabel = organization ? ((ja ? "組織" : zh ? "机构" : "Organization")) : ((ja ? "人物" : zh ? "联系人" : "Person"));
      return {
        id:node.id,type:"relationship",position:positions[node.id] ?? layout.positions.get(node.id) ?? {x:0,y:0},
        width:RELATIONSHIP_MAP_CARD_WIDTH,height:RELATIONSHIP_MAP_CARD_HEIGHT,
        ariaRole:"button",ariaLabel:`${(ja ? "開く" : zh ? "打开" : "Open")} ${label}, ${typeLabel}`,
        data:{label,typeLabel,subtitle,organization,cssColor:resolveRelationshipFrameColor(node).cssColor,muted:Boolean(query.trim())&&!focus.visible.has(node.id),match:Boolean(query.trim())&&focus.matches.has(node.id)}
      };
    });
  },[displayed,layout,focus,locale,zh,ja,query,positions]);
  const edges: Edge[] = useMemo(() => {
    if (!layout || !focus) return [];
    return layout.validEdges.map(edge => {
      const inferred = edge.kind === "shared_source", parent = edge.kind === "organization_parent", former = edge.status === "former";
      const label = parent ? ((ja ? "所属先" : zh ? "隶属于" : "Part of")) : inferred
        ? ((ja ? `共有メール ${edge.count ?? 2} 件` : zh ? `${edge.count ?? 2} 封共同邮件` : `${edge.count ?? 2} shared emails`))
        : [former ? ((ja ? "以前" : zh ? "曾任" : "Former")) : "",edge.label || ((ja ? "所属" : zh ? "所属机构" : "Affiliation"))].filter(Boolean).join(" · ");
      const active = !query.trim() || focus.matches.has(edge.source) || focus.matches.has(edge.target);
      return {
        ...edge,type:"smoothstep",pathOptions:inferred ? {offset:64,borderRadius:18} : undefined,sourceHandle:inferred ? "shared-source" : "source",targetHandle:inferred ? "shared-target" : "target",
        label,ariaLabel:label,interactionWidth:18,
        className:`om-relationship-map-edge ${parent ? "is-parent" : inferred ? "is-shared" : "is-affiliation"} ${former ? "is-former" : ""}`,
        style:{opacity:active ? 1 : .12},
        markerEnd:inferred ? undefined : {type:MarkerType.ArrowClosed,color:parent ? "var(--blue)" : "var(--green)",width:15,height:15},
        labelStyle:{fill:"var(--muted)",fontSize:11,fontWeight:550},labelBgStyle:{fill:"var(--panel)",fillOpacity:.95},labelBgPadding:[7,4] as [number,number],labelBgBorderRadius:5
      };
    });
  },[layout,focus,query,zh, ja]);

  function fit(ids?:Set<string>) {
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180;
    void flow?.fitView({nodes:ids ? nodes.filter(node => ids.has(node.id)) : nodes,padding:.22,minZoom:.08,maxZoom:1,duration});
  }
  if (loading) return <p role="status" className="om-object-row-meta">{t("loading")}</p>;
  if (error) return <div role="alert"><p>{error}</p><button className="om-button om-button-secondary" onClick={()=>setAttempt(n=>n+1)}>{(locale === "ja" ? "再試行" : zh?"重试":"Try again")}</button></div>;
  if (!data || !nodes.length) return <p className="om-object-row-meta">{t("empty")}</p>;
  const people = data.nodes.filter(node=>node.entityType==="person").length, organizations = data.nodes.length-people;
  const hasShared = data.edges.some(edge=>edge.kind==="shared_source");
  return <div className="om-relationship-graph om-relationship-map" aria-label={t("aria")} onKeyDown={event=>{
    if(event.key!=="Enter")return;
    const node=(event.target as Element).closest(".react-flow__node");
    const id=node?.getAttribute("data-id");
    if(id&&data.nodes.some(item=>item.id===id)){event.preventDefault();navigateClient(`/relationships/${id}`);}
  }}>
    <div className="om-relationship-map-toolbar">
      <form className="om-relationship-map-search" onSubmit={event=>{event.preventDefault();if(focus?.matches.size)fit(focus.visible);}}>
        <Search size={16} aria-hidden="true"/>
        <input ref={search} type="search" aria-label={(locale === "ja" ? "関係マップ検索" : zh?"搜索关系图":"Search relationship map")} placeholder={(locale === "ja" ? "人や組織を検索" : zh?"搜索联系人或机构":"Search people or organizations")} value={query} onChange={event=>setQuery(event.target.value)}/>
        {query ? <button type="button" onClick={()=>{setQuery("");search.current?.focus();}} aria-label={(locale === "ja" ? "検索をクリア" : zh?"清除搜索":"Clear search")}>×</button> : null}
        <button type="submit" disabled={!query.trim()||!focus?.matches.size}>{(locale === "ja" ? "見つける" : zh?"定位":"Find")}</button>
      </form>
      <button className="om-relationship-map-fit" type="button" onClick={()=>fit()}><Scan size={16} aria-hidden="true"/>{(locale === "ja" ? "すべてを表示" : zh?"显示全部":"Fit all")}</button>
    </div>
    <div className="om-relationship-map-summary">
      <span aria-live="polite">{query.trim() ? ((ja ? `${focus?.matches.size ?? 0} 件一致` : zh ? `${focus?.matches.size ?? 0} 个匹配结果` : `${focus?.matches.size ?? 0} ${focus?.matches.size === 1 ? "match" : "matches"}`)) : ((ja ? `${people} 人 · ${organizations} 組織` : zh ? `${people} 位联系人 · ${organizations} 个机构` : `${people} ${people===1?"person":"people"} · ${organizations} ${organizations===1?"organization":"organizations"}`))}</span>
      {hasShared?<label><input type="checkbox" checked={shared} onChange={event=>setShared(event.target.checked)}/>{(locale === "ja" ? "共有メールアドレス" : zh?"共同邮件":"Shared emails")}</label>:null}
    </div>
    {query.trim() && focus?.matches.size ? <div className="om-relationship-map-results" aria-label={(locale === "ja" ? "検索結果" : zh?"搜索结果":"Search results")}>
      {data.nodes.filter(node=>focus.matches.has(node.id)).map(node=><button key={node.id} type="button" onClick={()=>navigateClient(`/relationships/${node.id}`)}>
        {node.entityType==="organization"?<Building2 size={15} aria-hidden="true"/>:<UserRound size={15} aria-hidden="true"/>}
        <span>{contactNames(node,locale).primary}</span><span className="om-relationship-map-result-action">{zh?"打开":"Open"} ↗</span>
      </button>)}
    </div>:null}
    <div className="om-relationship-map-canvas">
      <ReactFlow<MapNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodesDraggable nodesConnectable={false} edgesFocusable={false} elementsSelectable
        minZoom={.08} maxZoom={1.6} fitView fitViewOptions={{padding:.22,maxZoom:1,minZoom:.08}} onInit={setFlow}
        ariaLabelConfig={{"controls.zoomIn.ariaLabel":(locale === "ja" ? "ズームイン" : zh?"放大":"Zoom in"),"controls.zoomOut.ariaLabel":(locale === "ja" ? "ズームアウト" : zh?"缩小":"Zoom out")}}
        onNodesChange={changes=>{const moves=[...changes].filter(change=>change.type==="position"&&change.position);if(moves.length)setPositions(current=>{const next={...current};for(const change of moves)if(change.type==="position"&&change.position)next[change.id]=change.position;return next;});}}
        onNodeClick={(_event,node)=>navigateClient(`/relationships/${node.id}`)}>
        <Background gap={24} size={1} color="var(--line)"/><Controls showInteractive={false} showFitView={false}/>
      </ReactFlow>
    </div>
    <div className="om-relationship-map-legend" aria-label={(locale === "ja" ? "接続の凡例" : zh?"连线图例":"Connection legend")}>
      <span><i className="is-parent"/>{(locale === "ja" ? "組織階層" : zh?"机构层级":"Organization hierarchy")}</span>
      <span><i className="is-affiliation"/>{(locale === "ja" ? "所属" : zh?"所属关系":"Affiliation")}</span>
      {hasShared?<span><i className="is-shared"/>{(locale === "ja" ? "共有メールアドレス（推定）" : zh?"共同邮件（推断）":"Shared emails (inferred)")}</span>:null}
      {data.edges.some(edge=>edge.status==="former")?<span><i className="is-former"/>{(locale === "ja" ? "元の所属" : zh?"历史所属关系":"Former affiliation")}</span>:null}
    </div>
  </div>;
}
