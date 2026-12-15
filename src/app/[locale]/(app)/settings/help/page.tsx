"use client";
import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { ChevronDown, Search } from "lucide-react";
import registry from "../../../../../../docs/feature-registry/features.json";
import { isLocalMode } from "@/lib/local-user";
import styles from "./help.module.css";
const groups = {
  mail: ["/inbox", "/settings/email", "/settings/connectors"],
  assistant: ["/manager", "/today", "/updates", "/settings/manager", "/settings/ai-features", "/settings/runtime", "/settings/usage", "/settings/updates"],
  workspace: ["/projects", "/calendar", "/relationships", "/knowledge"],
  extensions: ["/extensions"],
  settings: [],
} as const;
type Group = keyof typeof groups;
const categories = Object.keys(groups) as Group[];
function categoryFor(route: string): Group {
  if (route === "/settings/connectors/calendar") return "workspace";
  return categories.find(category => (groups[category] as readonly string[])
    .some(prefix => route === prefix || route.startsWith(prefix + "/"))) ?? "settings";
}
function searchText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase();
}
export default function HelpPage() {
  const t = useTranslations("featureHelp");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<Group>("mail");
  const mode = isLocalMode() ? "local" : "hosted";
  const query = searchText(search.trim());
  const terms = query ? query.split(/\s+/) : [];
  const topics = registry
    .filter((feature): feature is typeof feature & {route: string} => !!feature.route && feature.status === "active" && (feature.availability === "all" || feature.availability === mode))
    .map(feature => ({
      ...feature,
      category: categoryFor(feature.route),
      title: t(`topics.${feature.id}.title`),
      body: t(`topics.${feature.id}.body`),
    }));
  const visible = topics.filter(topic => query
    ? terms.every(term => searchText(`${topic.title} ${topic.body}`).includes(term))
    : topic.category === category);

  return (
    <section className={styles.help} aria-labelledby="help-title">
      <header className={styles.header}>
        <h2 id="help-title" className="om-section-title">{t("title")}</h2>
        <label className={styles.search}>
          <Search size={18} aria-hidden="true" />
          <span className={styles.searchLabel}>{t("search")}</span>
          <input type="search" placeholder={t("search")} value={search}
            onChange={event => setSearch(event.target.value)} />
        </label>
      </header>

      <div className={styles.categories} role="group" aria-label={t("browse")}>
        {categories.map(group => (
          <button key={group} type="button" aria-pressed={!query && group === category}
            onClick={() => { setSearch(""); setCategory(group); }}>
            {t(`groups.${group}`)}
          </button>
        ))}
      </div>

      {query && <p className={styles.results} role="status">
        {visible.length ? t("matches", { count: visible.length }) : t("empty")}
      </p>}
      <div className={styles.guides}>
        {visible.map(topic => (
          <details className={styles.guide} key={topic.id} id={topic.id}>
            <summary>
              <span>{topic.title}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className={styles.instructions}>
              <p>{topic.body}</p>
              <Link href={topic.route as Route}>{t("open")}</Link>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
