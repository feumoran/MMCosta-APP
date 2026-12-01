import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, Printer } from "lucide-react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { supabase } from "@/integrations/supabase/client";
import { brl, dateBR, pct } from "@/lib/erp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Kind = "despesas" | "resultado";
type Column = { label: string; type?: "money" | "pct" | "date" };
type Cell = string | number | null;

const statusNames: Record<string, string> = { pendente: "Pendente", aprovada: "Aprovada", paga: "Paga", lancado: "Lançado (caixa)", rejeitada: "Rejeitada", cancelada: "Cancelada" };

/** O Supabase devolve no máximo 1000 linhas por consulta: busca em páginas para o relatório não sair cortado. */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    all.push(...rows);
    if (rows.length < 1000) return all;
  }
}

type Purchase = { id: string; fornecedor: string; descricao: string | null; categoria: string; centro_custo_id: string; obra_id: string | null; vencimento: string; data_pagamento: string | null; status: string; origem: string | null; tipo_pagamento?: string | null; numero_documento: string | null; valor: number };
type Entry = { id: string; data: string; tipo: string; categoria: string; centro_custo_id: string; obra_id: string | null; descricao: string; funcionario: string | null; comprovante_numero: string | null; importacao_id: string | null; valor: number };

const format = (value: Cell, column: Column) => {
  if (value === null || value === "") return "—";
  if (column.type === "money") return brl.format(Number(value));
  if (column.type === "pct") return pct(Number(value));
  if (column.type === "date") return dateBR(String(value));
  return String(value);
};
const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function Reports() {
  const [kind, setKind] = useState<Kind>("despesas");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [work, setWork] = useState("todas");
  const [center, setCenter] = useState("todos");
  const [status, setStatus] = useState("todos");

  const { data, isLoading, error } = useQuery({
    queryKey: ["reports"], queryFn: async () => {
      const { data: allowed, error: pe } = await supabase.rpc("can_manage");
      if (pe) throw pe;
      if (!allowed) return null;
      const [works, centers, cats, imports, purchases, entries] = await Promise.all([
        fetchAll<{ id: string; nome: string; status: string; valor_contrato: number }>((a, b) => supabase.from("obras").select("id,nome,status,valor_contrato").order("nome").range(a, b)),
        fetchAll<{ id: string; nome: string; obra_id: string | null }>((a, b) => supabase.from("centros_custo").select("id,nome,obra_id").order("nome").range(a, b)),
        fetchAll<{ id: string; nome: string }>((a, b) => supabase.from("categorias_lancamento").select("id,nome").order("id").range(a, b)),
        fetchAll<{ id: string }>((a, b) => supabase.from("importacoes").select("id").eq("tipo", "comprovantes").order("id").range(a, b)),
        fetchAll<Purchase>((a, b) => supabase.from("compras").select("*").order("id").range(a, b)),
        fetchAll<Entry>((a, b) => supabase.from("lancamentos").select("*").is("deleted_at", null).order("id").range(a, b)),
      ]);
      return { works, centers, cats, imports: new Set(imports.map(i => i.id)), purchases, entries };
    },
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Carregando relatórios…</p>;
  if (error) return <p className="text-sm text-destructive">Não foi possível carregar os relatórios.</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Relatórios disponíveis apenas para administração e escritório.</p>;

  const inPeriod = (date: string) => (!from || date >= from) && (!to || date <= to);
  const workName = (id: string | null) => data.works.find(w => w.id === id)?.nome ?? "";
  const centerName = (id: string) => data.centers.find(c => c.id === id)?.nome ?? "";
  const categoryName = (id: string) => data.cats.find(c => c.id === id)?.nome ?? id;

  let title: string, columns: Column[], rows: Cell[][], totals: Cell[];
  if (kind === "despesas") {
    // O reembolso do caixa (compra de origem "comprovante") fica de fora: os itens do caixa já entram um a um.
    const purchases = data.purchases.filter(c => c.origem !== "comprovante").map(c => {
      const obra = c.obra_id ?? data.centers.find(x => x.id === c.centro_custo_id)?.obra_id ?? null;
      return { date: c.data_pagamento ?? c.vencimento, source: "Compra / pagamento", who: c.fornecedor, text: c.descricao ?? "", category: c.categoria, center: c.centro_custo_id, obra, status: c.status, payment: c.tipo_pagamento ?? "", doc: c.numero_documento ?? "", value: Number(c.valor) };
    });
    const boxes = data.entries.filter(e => e.tipo === "pagamento" && e.importacao_id && data.imports.has(e.importacao_id)).map(e => ({ date: e.data, source: "Caixa obra", who: e.funcionario ?? "", text: e.descricao, category: e.categoria, center: e.centro_custo_id, obra: e.obra_id, status: "lancado", payment: "", doc: e.comprovante_numero ?? "", value: Number(e.valor) }));
    const list = [...purchases, ...boxes]
      .filter(r => inPeriod(r.date) && (work === "todas" || r.obra === work) && (center === "todos" || r.center === center) && (status === "todos" ? r.status !== "cancelada" && r.status !== "rejeitada" : r.status === status))
      .sort((a, b) => b.date.localeCompare(a.date));
    title = "Despesas e compras";
    columns = [{ label: "Data", type: "date" }, { label: "Origem" }, { label: "Fornecedor / funcionário" }, { label: "Descrição" }, { label: "Categoria" }, { label: "Centro de custo" }, { label: "Obra" }, { label: "Status" }, { label: "Dados do pagamento" }, { label: "NF / comprovante" }, { label: "Valor", type: "money" }];
    rows = list.map(r => [r.date, r.source, r.who, r.text, categoryName(r.category), centerName(r.center), workName(r.obra), statusNames[r.status] ?? r.status, r.payment, r.doc, r.value]);
    totals = ["", "Total", "", "", "", "", "", "", "", "", list.reduce((s, r) => s + r.value, 0)];
  } else {
    const list = data.works.filter(w => work === "todas" || w.id === work).map(w => {
      const own = data.entries.filter(e => e.obra_id === w.id && inPeriod(e.data));
      const received = own.filter(e => e.tipo === "recebimento").reduce((s, e) => s + Number(e.valor), 0);
      const paid = own.filter(e => e.tipo === "pagamento").reduce((s, e) => s + Number(e.valor), 0);
      return { w, received, paid };
    });
    const percent = (received: number, paid: number) => received > 0 ? (received - paid) / received * 100 : null;
    const received = list.reduce((s, r) => s + r.received, 0), paid = list.reduce((s, r) => s + r.paid, 0), contract = list.reduce((s, r) => s + Number(r.w.valor_contrato), 0);
    title = "Resultado por obra";
    columns = [{ label: "Obra" }, { label: "Situação" }, { label: "Contrato", type: "money" }, { label: "Recebido", type: "money" }, { label: "Pago", type: "money" }, { label: "Resultado", type: "money" }, { label: "Resultado %", type: "pct" }];
    rows = list.map(r => [r.w.nome, r.w.status === "concluida" ? "Concluída" : "Em andamento", Number(r.w.valor_contrato), r.received, r.paid, r.received - r.paid, percent(r.received, r.paid)]);
    totals = ["Total", "", contract, received, paid, received - paid, percent(received, paid)];
  }

  const period = from || to ? `Período: ${from ? dateBR(from) : "início"} a ${to ? dateBR(to) : "hoje"}` : "Período: todo o histórico";
  const filters = [period, work !== "todas" ? `Obra: ${workName(work)}` : "", kind === "despesas" && center !== "todos" ? `Centro de custo: ${centerName(center)}` : "", kind === "despesas" && status !== "todos" ? `Status: ${statusNames[status]}` : ""].filter(Boolean).join(" · ");

  const exportExcel = () => {
    // Textos vão como célula de texto (nunca fórmula); valores e percentuais continuam numéricos.
    const toExcel = (value: Cell, column: Column): Cell => column.type === "date" && value ? dateBR(String(value)) : value;
    const sheet = XLSX.utils.aoa_to_sheet([[`MMcosta Engenharia — ${title}`], [filters], [], columns.map(c => c.label), ...[...rows, totals].map(row => row.map((v, i) => toExcel(v, columns[i]!)))]);
    for (let r = 4; r <= rows.length + 4; r++) columns.forEach((column, c) => {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell?.t === "n") cell.z = column.type === "pct" ? '0.0"%"' : "#,##0.00";
    });
    sheet["!cols"] = columns.map(c => ({ wch: c.type ? 16 : 26 }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, title.slice(0, 31));
    XLSX.writeFile(book, `${kind === "despesas" ? "despesas-compras" : "resultado-por-obra"}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const exportPdf = () => {
    const page = window.open("", "_blank");
    if (!page) { toast.error("O navegador bloqueou a janela. Libere pop-ups para gerar o PDF."); return; }
    const line = (row: Cell[], tag: "td" | "th") => `<tr>${row.map((v, i) => `<${tag}${columns[i]!.type && columns[i]!.type !== "date" ? ' class="n"' : ""}>${v === "" && tag === "th" ? "" : escapeHtml(format(v, columns[i]!))}</${tag}>`).join("")}</tr>`;
    page.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>@page{size:A4 landscape;margin:12mm}body{font:11px Arial,sans-serif;color:#111}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 12px;color:#555}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}thead th,tfoot th{background:#eee}thead{display:table-header-group}tfoot{display:table-row-group}.n{text-align:right;white-space:nowrap}</style></head><body><h1>MMcosta Engenharia — ${escapeHtml(title)}</h1><p>${escapeHtml(filters)} · Gerado em ${dateBR(new Date())}</p><table><thead><tr>${columns.map(c => `<th>${escapeHtml(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => line(r, "td")).join("")}</tbody><tfoot>${line(totals, "th")}</tfoot></table></body></html>`);
    page.document.close();
    page.focus();
    page.print();
  };

  return <div className="space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="font-display text-3xl font-bold">Relatórios</h1><p className="text-sm text-muted-foreground">Escolha o relatório, filtre e exporte.</p></div>
      <div className="flex gap-2">
        <Button variant="outline" disabled={!rows.length} onClick={exportExcel}><FileSpreadsheet />Exportar Excel</Button>
        <Button disabled={!rows.length} onClick={exportPdf}><Printer />Exportar PDF</Button>
      </div>
    </header>
    <div className="grid gap-3 rounded-lg bg-muted p-4 sm:grid-cols-2 xl:grid-cols-6">
      <label className="space-y-1 text-xs text-muted-foreground">Relatório<Select value={kind} onValueChange={v => setKind(v as Kind)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="despesas">Despesas e compras</SelectItem><SelectItem value="resultado">Resultado por obra</SelectItem></SelectContent></Select></label>
      <label className="space-y-1 text-xs text-muted-foreground">De<Input type="date" className="font-mono" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-muted-foreground">Até<Input type="date" className="font-mono" value={to} onChange={e => setTo(e.target.value)} /></label>
      <label className="space-y-1 text-xs text-muted-foreground">Obra<Select value={work} onValueChange={setWork}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todas">Todas as obras</SelectItem>{data.works.map(w => <SelectItem key={w.id} value={w.id}>{w.nome}</SelectItem>)}</SelectContent></Select></label>
      {kind === "despesas" && <label className="space-y-1 text-xs text-muted-foreground">Centro de custo<Select value={center} onValueChange={setCenter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os centros</SelectItem>{data.centers.map(c => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}</SelectContent></Select></label>}
      {kind === "despesas" && <label className="space-y-1 text-xs text-muted-foreground">Status<Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="todos">Todos os válidos</SelectItem>{Object.entries(statusNames).map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select></label>}
    </div>
    <p className="text-sm text-muted-foreground">{rows.length} {rows.length === 1 ? "linha" : "linhas"} · {filters}</p>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="border-y bg-muted/50 text-left text-[11px] uppercase text-muted-foreground"><tr>{columns.map(c => <th key={c.label} className={`px-3 py-3 ${c.type && c.type !== "date" ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, r) => <tr key={r} className="border-b">{row.map((v, i) => <td key={i} className={`px-3 py-2 ${columns[i]!.type && columns[i]!.type !== "date" ? "text-right font-mono" : ""}`}>{format(v, columns[i]!)}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={columns.length} className="p-10 text-center text-muted-foreground">Nenhum registro para estes filtros.</td></tr>}
        </tbody>
        {rows.length > 0 && <tfoot className="border-t-2 font-bold"><tr>{totals.map((v, i) => <td key={i} className={`px-3 py-3 ${columns[i]!.type && columns[i]!.type !== "date" ? "text-right font-mono" : ""}`}>{v === "" ? "" : format(v, columns[i]!)}</td>)}</tr></tfoot>}
      </table>
    </div>
  </div>;
}
