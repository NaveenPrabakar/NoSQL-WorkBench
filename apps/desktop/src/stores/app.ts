import { create } from "zustand";
import type { ConnectionConfig, ConnectionSummary, MongoCatalog, RedisKeyRef, SavedConnection, SavedQuery, SaveQueryInput } from "@nosql-studio/shared-types";
import { studio } from "../lib/studio";
import { redisTabId } from "../features/browser/redisBrowserState";
import { cassandraTabId, type CassandraTableRef } from "../features/browser/cassandraBrowserState";
import { queryClient } from "../lib/queryClient";

type Theme = "dark" | "light";
const loadTheme = (): Theme => {
  try { return localStorage.getItem("nosql-studio.theme") === "dark" ? "dark" : "light"; }
  catch { return "light"; }
};
export interface RunStats { rows: number; scanned?: number; ms: number; cu?: number }
export const isQueryTab = (id: string) => id.startsWith("query:");
export const LOG_TAB = "sys:oplog"; // a colon can't appear in a table name, so it can never clash with one

interface AppState {
  theme: Theme;
  connection: ConnectionSummary | null;
  saved: SavedConnection[];
  canStoreSecrets: boolean;
  tables: string[];
  mongoCatalog: MongoCatalog | null;
  redisTabs: Record<string, RedisKeyRef>;
  openRedisKey: (key: RedisKeyRef) => void;
  selectRedisDatabase: (database: number) => Promise<string | null>;
  cassandraTabs: Record<string, CassandraTableRef>;
  cassandraSession: number; // bumped per connection, so a reconnect never shows cached schema
  openCassandraTable: (table: CassandraTableRef) => void;
  loadMongoCatalog: (database?: string) => Promise<string | null>;
  openTabs: string[];
  activeTab: string | null;
  stats: Record<string, RunStats>;
  drafts: Record<string, string>; // initial editor text per query tab
  queryParams: Record<string, string>;
  queries: SavedQuery[];
  queryCount: number;
  browserWidth: number;
  showConnect: boolean;
  toggleTheme: () => void;
  setShowConnect: (v: boolean) => void;
  setBrowserWidth: (w: number) => void;
  openTable: (name: string) => void;
  newQuery: (initial?: string) => void;
  openLog: () => void;
  closeTab: (name: string) => void;
  setActiveTab: (name: string) => void;
  setStats: (table: string, s: RunStats) => void;
  setDraft: (id: string, text: string) => void;
  setQueryParams: (id: string, text: string) => void;
  openSavedQuery: (query: SavedQuery) => void;
  loadQueries: () => Promise<void>;
  saveQuery: (input: SaveQueryInput) => Promise<string | null>;
  deleteQuery: (id: string) => Promise<string | null>;
  refreshTables: () => Promise<void>;
  loadSaved: () => Promise<void>;
  saveConn: (config: ConnectionConfig) => Promise<string | null>;
  duplicateConn: (id: string, newId: string, name: string) => Promise<string | null>;
  removeSaved: (id: string) => Promise<void>;
  connect: (config: ConnectionConfig, remember?: boolean) => Promise<string | null>; // error message, or null on success
  disconnect: () => Promise<void>;
}

export const useApp = create<AppState>((set, get) => ({
  theme: loadTheme(),
  connection: null,
  saved: [],
  canStoreSecrets: false,
  tables: [],
  mongoCatalog: null,
  redisTabs: {},
  openRedisKey: (key) => set((s) => {
    const id = redisTabId(key);
    return { redisTabs: { ...s.redisTabs, [id]: key }, openTabs: s.openTabs.includes(id) ? s.openTabs : [...s.openTabs, id], activeTab: id };
  }),
  cassandraTabs: {},
  cassandraSession: 0,
  openCassandraTable: (table) => set((s) => {
    const id = cassandraTabId(table);
    return { cassandraTabs: { ...s.cassandraTabs, [id]: table }, openTabs: s.openTabs.includes(id) ? s.openTabs : [...s.openTabs, id], activeTab: id };
  }),
  selectRedisDatabase: async (database) => {
    const result = await studio.redisSelectDatabase(database);
    if (!result.ok) return result.error;
    set((s) => {
      if (s.connection?.engine !== "redis") return {};
      const openTabs = s.openTabs.filter((id) => !s.redisTabs[id]);
      return {
        connection: { ...s.connection, redis: { database: result.data, topology: "standalone" } },
        redisTabs: {}, openTabs, activeTab: s.activeTab && openTabs.includes(s.activeTab) ? s.activeTab : openTabs.at(-1) ?? null,
        stats: {},
      };
    });
    return null;
  },
  loadMongoCatalog: async (database) => {
    const res = await studio.mongoCatalog(database);
    if (!res.ok) return res.error;
    const catalog = res.data;
    set((s) => ({
      mongoCatalog: catalog, tables: catalog.collections.map((c) => c.name),
      connection: s.connection ? { ...s.connection, database: catalog.database } : null,
      ...(database !== undefined ? { openTabs: [], activeTab: null, stats: {} } : {}),
    }));
    return null;
  },
  openTabs: [],
  activeTab: null,
  stats: {},
  drafts: {},
  queryParams: {},
  queries: [],
  queryCount: 0,
  browserWidth: 270,
  showConnect: true,

  toggleTheme: () =>
    set((s) => {
      const theme = s.theme === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", theme === "dark");
      try { localStorage.setItem("nosql-studio.theme", theme); } catch { /* storage unavailable */ }
      return { theme };
    }),
  setShowConnect: (showConnect) => set({ showConnect }),
  setBrowserWidth: (browserWidth) => set({ browserWidth: Math.min(520, Math.max(180, browserWidth)) }),
  openTable: (name) => set((s) => ({ openTabs: s.openTabs.includes(name) ? s.openTabs : [...s.openTabs, name], activeTab: name })),
  openLog: () => set((s) => ({ openTabs: s.openTabs.includes(LOG_TAB) ? s.openTabs : [...s.openTabs, LOG_TAB], activeTab: LOG_TAB })),
  newQuery: (initial) =>
    set((s) => {
      const n = s.queryCount + 1;
      const id = `query:${n}`;
      const table = s.activeTab && !isQueryTab(s.activeTab) ? s.activeTab : s.tables[0];
      const draft = initial ?? (table ? `SELECT * FROM "${table}"` : "SELECT * FROM ");
      return { queryCount: n, openTabs: [...s.openTabs, id], activeTab: id, drafts: { ...s.drafts, [id]: draft }, queryParams: { ...s.queryParams, [id]: "" } };
    }),
  openSavedQuery: (query) =>
    set((s) => {
      const id = `query:saved:${query.id}`;
      return {
        openTabs: s.openTabs.includes(id) ? s.openTabs : [...s.openTabs, id],
        activeTab: id,
        drafts: { ...s.drafts, [id]: query.statement },
        queryParams: { ...s.queryParams, [id]: query.parameters ? JSON.stringify(query.parameters) : "" },
      };
    }),
  setDraft: (id, text) => set((s) => ({ drafts: { ...s.drafts, [id]: text } })),
  setQueryParams: (id, text) => set((s) => ({ queryParams: { ...s.queryParams, [id]: text } })),
  closeTab: (name) =>
    set((s) => {
      const openTabs = s.openTabs.filter((t) => t !== name);
      const activeTab = s.activeTab === name ? (openTabs[Math.max(0, s.openTabs.indexOf(name) - 1)] ?? null) : s.activeTab;
      const redisTabs = { ...s.redisTabs };
      delete redisTabs[name];
      const cassandraTabs = { ...s.cassandraTabs };
      delete cassandraTabs[name];
      return { openTabs, activeTab, redisTabs, cassandraTabs };
    }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setStats: (table, s) => set((st) => ({ stats: { ...st.stats, [table]: s } })),
  loadQueries: async () => {
    const res = await studio.listQueries();
    if (res.ok) set({ queries: res.data.queries });
  },
  saveQuery: async (input) => {
    const res = await studio.saveQuery(input);
    if (!res.ok) return res.error;
    set({ queries: res.data.queries });
    return null;
  },
  deleteQuery: async (id) => {
    const res = await studio.deleteQuery(id);
    if (!res.ok) return res.error;
    set({ queries: res.data.queries });
    return null;
  },

  refreshTables: async () => {
    const res = await studio.listTables();
    if (res.ok) set({ tables: res.data });
  },
  loadSaved: async () => {
    const res = await studio.listConnections();
    if (res.ok) set({ saved: res.data.connections, canStoreSecrets: res.data.canStoreSecrets });
  },
  saveConn: async (config) => {
    const res = await studio.saveConnection(config);
    if (!res.ok) return res.error;
    set({ saved: res.data.connections, canStoreSecrets: res.data.canStoreSecrets });
    return null;
  },
  duplicateConn: async (id, newId, name) => {
    const res = await studio.duplicateConnection(id, newId, name);
    if (!res.ok) return res.error;
    set({ saved: res.data.connections, canStoreSecrets: res.data.canStoreSecrets });
    return null;
  },
  removeSaved: async (id) => {
    const res = await studio.deleteConnection(id);
    if (res.ok) set({ saved: res.data.connections, canStoreSecrets: res.data.canStoreSecrets });
  },
  connect: async (config, remember = false) => {
    const res = await studio.openConnection(config);
    if (!res.ok) return res.error;
    if (remember) await get().saveConn(config); // only remember connections that actually work
    queryClient.removeQueries({ queryKey: ["cassandra"] });
    set({ cassandraSession: get().cassandraSession + 1, cassandraTabs: {}, mongoCatalog: null, redisTabs: {}, connection: res.data.summary, tables: res.data.tables, openTabs: [], activeTab: null, stats: {}, drafts: {}, queryParams: {}, queryCount: 0, showConnect: false });
    return null;
  },
  disconnect: async () => {
    await studio.closeConnection();
    queryClient.removeQueries({ queryKey: ["cassandra"] });
    set({ cassandraTabs: {}, mongoCatalog: null, redisTabs: {}, connection: null, tables: [], openTabs: [], activeTab: null, stats: {}, drafts: {}, queryParams: {}, queryCount: 0, showConnect: true });
  },
}));
