import { createFileRoute } from "@tanstack/react-router";
import { Reports } from "@/components/erp/relatorios";
export const Route = createFileRoute("/_authenticated/relatorios")({
  head: () => ({
    meta: [
      { title: "Relatórios | MMcosta Engenharia" },
      { name: "description", content: "Relatórios de despesas, compras e resultado por obra." },
      { property: "og:title", content: "Relatórios | MMcosta Engenharia" },
      { property: "og:description", content: "Relatórios de despesas, compras e resultado por obra." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Reports,
});
