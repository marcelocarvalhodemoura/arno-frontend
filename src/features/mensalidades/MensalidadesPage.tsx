import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  activeFeeSchedule,
  BRANCH_LABELS,
  periodFor,
  YOUTH_BRANCHES,
  type MensalidadeCell,
  type MensalidadeReport,
  type MensalidadeRow,
  type MemberRole,
  type MemberStatus,
  type PaymentMethod,
  type YouthBranchId,
} from "@/domain";
import PageHeader from "@/shared/ui/PageHeader";
import FeeCategoryBadge from "@/features/fee-schedule/FeeCategoryBadge";
import { monthsLabel } from "./charge-months";
import MensalidadeFormulaTable, { formulaText } from "./MensalidadeFormula";
import PaidAllocation from "@/features/allocations/PaidAllocation";
import StatCard, { Badge } from "@/shared/ui/StatCard";
import { PageGuide, mensalidadesGuide } from "@/features/help";
import PageLoader from "@/shared/ui/PageLoader";
import FetchOverlay from "@/shared/ui/FetchOverlay";
import ListingResults from "@/shared/ui/ListingResults";
import FilterBar from "@/shared/ui/FilterBar";
import { PeriodField } from "@/shared/ui/PeriodControl";
import Pager from "@/shared/ui/Pager";
import Modal from "@/shared/ui/Modal";
import SubmitButton from "@/shared/ui/SubmitButton";
import SearchableSelect from "@/shared/ui/SearchableSelect";
import { AnimatePresence } from "framer-motion";
import {
  brl,
  formatDate,
  methodLabel,
  MONTHS,
  PAYMENT_METHOD_OPTIONS,
  roleLabel,
  settlementLabel,
  todayISO,
} from "@/shared/lib/format";
import { matchesQuery, usePagedList } from "@/shared/lib/listing";
import { usePeriod } from "@/shared/lib/period";
import { useFetch } from "@/shared/hooks/use-fetch";
import { useFlashId } from "@/shared/hooks/use-flash-id";
import { AnimatedRow, AnimatedTableBody } from "@/shared/ui/AnimatedTable";
import { api } from "@/core/http";
import { useToast } from "@/shared/feedback/toast";

/** Só até a grade carregar: os meses cobrados vêm da API (tela Meses de cobrança). */
const DEFAULT_MONTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11];

/** Valor da taxa do clube (+ diluição) no mês, conforme a composição. */
function clubFeeHint(branch: string, dueDate: string | null) {
  const period = periodFor(activeFeeSchedule(), dueDate);
  const parts = branch === "pioneiro" ? period.pioneer : period.regular;
  if (!parts.clubOnTime && !parts.clubLate) return " (sem taxa do clube na composição deste mês)";
  const dilution = parts.dilution ? ` + diluição ${brl(parts.dilution)}` : "";
  return ` (clube ${brl(parts.clubOnTime)} no prazo · ${brl(parts.clubLate)} após o vencimento${dilution})`;
}

export default function Mensalidades() {
  const navigate = useNavigate();
  const toast = useToast();
  const { year, month, setYear, setMonth } = usePeriod();
  const list = useFetch<MensalidadeReport>(`/mensalidades?year=${year}`);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [generating, setGenerating] = useState(false);
  const channels = useFetch<{ email: boolean; whatsapp: boolean }>("/notify/status");
  const [flashId, flash] = useFlashId();
  const [searchParams] = useSearchParams();
  // A ficha do associado abre a grade já filtrada pelo nome (?busca=).
  const [query, setQuery] = useState(() => searchParams.get("busca") ?? "");
  const [branch, setBranch] = useState<YouthBranchId | "">("");
  const [statusFilter, setStatusFilter] = useState<MemberStatus | "">("active");
  const [roleFilter, setRoleFilter] = useState<MemberRole | "">("");
  const [picked, setPicked] = useState<{ row: MensalidadeRow; cell: MensalidadeCell } | null>(null);
  const [paidAtDraft, setPaidAtDraft] = useState(todayISO());
  const [methodDraft, setMethodDraft] = useState<PaymentMethod>("pix");
  const [busy, setBusy] = useState(false);
  const [dueDayDraft, setDueDayDraft] = useState("");
  const [alsoSettleIds, setAlsoSettleIds] = useState<string[]>([]);
  const today = todayISO();
  const currentMonth = Number(today.slice(5, 7));
  const currentYear = Number(today.slice(0, 4));

  const rows = list.data?.rows ?? [];
  const months = list.data?.months ?? DEFAULT_MONTHS;
  const chargeMonth = months.includes(month) ? month : months.includes(currentMonth) ? currentMonth : (months[0] ?? 3);
  const dueDay = list.data?.dueDay ?? 10;

  useEffect(() => {
    if (list.data?.dueDay) setDueDayDraft(String(list.data.dueDay));
  }, [list.data?.dueDay]);
  const filtered = useMemo(
    () =>
      rows.filter((row) => {
        if (branch && row.branch !== branch) return false;
        if (statusFilter && row.memberStatus !== statusFilter) return false;
        if (roleFilter && row.role !== roleFilter) return false;
        return matchesQuery(query, [row.name, BRANCH_LABELS[row.branch], roleLabel(row.role), `dia ${row.dueDay}`]);
      }),
    [rows, branch, statusFilter, roleFilter, query],
  );
  const listing = usePagedList(filtered, [query, branch, statusFilter, roleFilter, year].join("|"));
  const summary = useMemo(() => {
    const totals = { paid: 0, pending: 0, overdue: 0, openAmount: 0, paidAmount: 0 };
    for (const row of filtered) {
      for (const cell of row.cells) {
        if (cell.status === "paid") {
          totals.paid += 1;
          totals.paidAmount += cell.amount;
        } else if (cell.status === "pending") {
          totals.pending += 1;
          totals.openAmount += cell.amount;
        } else if (cell.status === "overdue") {
          totals.overdue += 1;
          totals.openAmount += cell.amount;
        }
      }
    }
    return totals;
  }, [filtered]);

  function openMonth(target: number) {
    setMonth(target);
    navigate("/fluxo");
  }

  async function notify(kind: "charge" | "receipt", transactionIds?: string[], targetMonth?: number) {
    setBusy(true);
    try {
      const result = await api<{ queued: number; sent: number; failed: number; skipped: number }>(
        "/mensalidades/notify",
        {
          method: "POST",
          body: JSON.stringify({
            year,
            kind,
            month: targetMonth,
            transactionIds,
          }),
        },
      );
      const parts = [
        result.queued ? `${result.queued} na fila` : "",
        result.sent ? `${result.sent} enviado(s)` : "",
        result.skipped ? `${result.skipped} sem contato` : "",
        result.failed ? `${result.failed} falhou(aram)` : "",
      ].filter(Boolean);
      toast.success(parts.length ? `${parts.join(" · ")}.` : "Nada a disparar.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível disparar");
    } finally {
      setBusy(false);
    }
  }

  async function saveDueDay() {
    const next = Number(dueDayDraft);
    if (!Number.isInteger(next) || next < 1 || next > 31) {
      toast.error("Informe um dia entre 1 e 31.");
      return;
    }
    setBusy(true);
    try {
      await api("/settings", {
        method: "PATCH",
        body: JSON.stringify({ mensalidadeDueDay: next }),
      });
      toast.success("Dia de vencimento atualizado.");
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar o vencimento");
    } finally {
      setBusy(false);
    }
  }

  const siblingOpenCells = useMemo(() => {
    if (!picked || picked.cell.status === "paid" || picked.cell.status === "none") return [];
    const siblingIds = new Set(picked.row.siblingIds ?? []);
    if (!siblingIds.size) return [];
    return rows
      .filter((row) => siblingIds.has(row.memberId))
      .map((row) => {
        const cell = row.cells.find((item) => item.month === picked.cell.month);
        if (!cell || cell.status === "paid" || cell.status === "none" || !cell.transactionId) return null;
        return { row, cell };
      })
      .filter((item): item is { row: MensalidadeRow; cell: MensalidadeCell } => Boolean(item));
  }, [picked, rows]);

  /** Outros meses em aberto do mesmo jovem (adiantamento). */
  const otherOpenMonths = useMemo(() => {
    if (!picked || picked.cell.status === "paid" || picked.cell.status === "none") return [];
    return picked.row.cells.filter(
      (cell) =>
        cell.month !== picked.cell.month &&
        cell.status !== "paid" &&
        cell.status !== "none" &&
        Boolean(cell.transactionId),
    );
  }, [picked]);

  const alsoSettleExtras = useMemo(() => {
    if (!picked) return { months: 0, siblings: 0, amountOnTime: 0, amountLate: 0 };
    const siblingIds = new Set(siblingOpenCells.map(({ cell }) => cell.transactionId!));
    const monthIds = new Set(otherOpenMonths.map((cell) => cell.transactionId!));
    let months = 0;
    let siblings = 0;
    let amountOnTime = 0;
    let amountLate = 0;
    for (const id of alsoSettleIds) {
      if (monthIds.has(id)) {
        months += 1;
        const cell = otherOpenMonths.find((item) => item.transactionId === id);
        if (cell) {
          amountOnTime += cell.onTimeAmount;
          amountLate += cell.lateAmount;
        }
      } else if (siblingIds.has(id)) {
        siblings += 1;
        const hit = siblingOpenCells.find(({ cell }) => cell.transactionId === id);
        if (hit) {
          amountOnTime += hit.cell.onTimeAmount;
          amountLate += hit.cell.lateAmount;
        }
      }
    }
    return { months, siblings, amountOnTime, amountLate };
  }, [picked, alsoSettleIds, otherOpenMonths, siblingOpenCells]);

  function settleExtraLabel(timing: "on_time" | "late") {
    if (!picked) return "";
    const total =
      (timing === "late" ? picked.cell.lateAmount : picked.cell.onTimeAmount) +
      (timing === "late" ? alsoSettleExtras.amountLate : alsoSettleExtras.amountOnTime);
    const parts: string[] = [];
    const count = 1 + alsoSettleIds.length;
    if (alsoSettleExtras.months && alsoSettleExtras.siblings) {
      parts.push(`${count} mensalidades`);
    } else if (alsoSettleExtras.months) {
      parts.push(`${1 + alsoSettleExtras.months} meses`);
    } else if (alsoSettleExtras.siblings) {
      parts.push(`${1 + alsoSettleExtras.siblings} jovens`);
    }
    return parts.length ? ` (${parts.join(" · ")} · ${brl(total)})` : ` (${brl(total)})`;
  }

  function toggleAlsoSettle(id: string, checked: boolean) {
    setAlsoSettleIds((current) => (checked ? [...current, id] : current.filter((item) => item !== id)));
  }

  async function settle(timing: "on_time" | "late") {
    if (!picked?.cell.transactionId) return;
    const paidAt = paidAtDraft || todayISO();
    const transactionIds = [
      picked.cell.transactionId,
      ...alsoSettleIds.filter((id) => id !== picked.cell.transactionId),
    ];
    setBusy(true);
    try {
      const tx = await api<{
        amount: number;
        settled?: number;
        paymentStatus?: string;
        paidAt?: string;
        notify?: { queued: number; sent: number; failed: number; skipped: number; note?: string };
      }>("/mensalidades/settle", {
        method: "PATCH",
        body: JSON.stringify({
          transactionIds,
          timing,
          paidAt,
          notifyReceipt: true,
          method: methodDraft,
        }),
      });
      const label = `${timing === "on_time" ? "pontual" : "com atraso"} · ${methodLabel(methodDraft)}`;
      const count = tx.settled ?? transactionIds.length;
      const notify = tx.notify;
      const notifyParts = notify
        ? [
            notify.queued ? `${notify.queued} recibo(s) na fila` : "",
            notify.sent ? `${notify.sent} enviado(s)` : "",
            notify.skipped ? `${notify.skipped} sem contato` : "",
            notify.failed ? `${notify.failed} falhou(aram)` : "",
            notify.note ?? "",
          ].filter(Boolean)
        : [];
      const base =
        count === 1
          ? `Mensalidade registrada como ${label} (${brl(tx.amount)})`
          : `${count} mensalidades registradas como ${label} (${brl(tx.amount)})`;
      toast.success(notifyParts.length ? `${base}. ${notifyParts.join(" · ")}.` : `${base}.`);
      if (picked) flash(picked.row.memberId);
      setPicked(null);
      setAlsoSettleIds([]);
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível registrar o pagamento");
    } finally {
      setBusy(false);
    }
  }

  async function setClubFee(transactionId: string, clubFeeIncluded: boolean) {
    setBusy(true);
    try {
      const tx = await api<{ amount: number; clubFeeIncluded?: boolean }>("/mensalidades/club-fee", {
        method: "PATCH",
        body: JSON.stringify({ transactionId, clubFeeIncluded }),
      });
      toast.success(clubFeeIncluded ? "Taxa do clube incluída neste mês." : "Taxa do clube removida neste mês.");
      setPicked((current) =>
        current && current.cell.transactionId === transactionId
          ? {
              ...current,
              cell: {
                ...current.cell,
                clubFeeIncluded,
                amount: tx.amount,
              },
            }
          : current,
      );
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível alterar a taxa do clube");
    } finally {
      setBusy(false);
    }
  }

  async function setClubFeeBulk(clubFeeIncluded: boolean) {
    const label = MONTHS[chargeMonth - 1];
    const action = clubFeeIncluded ? "incluir" : "remover";
    if (
      !confirm(
        `Confirma ${action} a taxa do clube (e a diluição) em todas as mensalidades pendentes de ${label}/${year}? Valores especiais de família não mudam.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ updated: number }>("/mensalidades/club-fee/bulk", {
        method: "POST",
        body: JSON.stringify({ year, month: chargeMonth, clubFeeIncluded }),
      });
      toast.success(
        result.updated
          ? `${result.updated} mensalidade(s) atualizada(s) em ${label}.`
          : `Nenhuma mensalidade pendente alterada em ${label}.`,
      );
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível aplicar em massa");
    } finally {
      setBusy(false);
    }
  }

  if (!list.data) {
    if (list.error) return <p className="error">{list.error}</p>;
    return <PageLoader label="Carregando mensalidades…" />;
  }

  async function generateYear() {
    setGenerating(true);
    try {
      const result = await api<{ created: number }>("/mensalidades/generate", {
        method: "POST",
        body: JSON.stringify({ year }),
      });
      toast.success(`${result.created} mensalidades de ${year} geradas.`);
      setConfirmGenerate(false);
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível gerar as cobranças");
    } finally {
      setGenerating(false);
    }
  }

  // Ano sem cobranças: só mostra o aviso. Ver a grade não cria nada; gerar é uma ação explícita.
  if (list.data.generated === false) {
    return (
      <div>
        <PageHeader
          kicker="Mensalidades"
          title={`Ano escoteiro ${year}`}
          subtitle="As cobranças deste ano ainda não foram geradas."
          actions={
            <div className="page-head__actions">
              <PageGuide guide={mensalidadesGuide} />
              <button className="btn btn-outline" type="button" onClick={() => navigate("/meses-cobranca")}>
                Meses de cobrança
              </button>
            </div>
          }
        />
        <article className="card">
          <FilterBar>
            <PeriodField year={year} month={month} setYear={setYear} setMonth={setMonth} />
          </FilterBar>
          <div className="empty-year">
            <h3>As cobranças de {year} ainda não foram geradas</h3>
            <p className="muted">
              Olhar a grade não cria nada. Gere quando o ano estiver confirmado: serão{" "}
              <strong>{list.data.toGenerate ?? 0} mensalidades</strong> pendentes ({monthsLabel(months)}) dos associados
              ativos, que passam a aparecer no Fluxo de caixa e nas cobranças.
            </p>
            {confirmGenerate ? (
              <div className="empty-year__confirm">
                <span>
                  Gerar {list.data.toGenerate ?? 0} mensalidades pendentes de {year}?
                </span>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmGenerate(false)}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={generating}
                  onClick={() => void generateYear()}
                >
                  {generating ? "Gerando…" : `Sim, gerar ${year}`}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!list.data.toGenerate}
                onClick={() => setConfirmGenerate(true)}
              >
                Gerar cobranças de {year}
              </button>
            )}
          </div>
        </article>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        kicker="Mensalidades"
        title={`Ano escoteiro ${year}`}
        subtitle={`Cobrança: ${monthsLabel(months)}. Valores conforme a Composição da mensalidade. Vencimento todo dia ${dueDay}.`}
        actions={
          <div className="page-head__actions">
            <PageGuide guide={mensalidadesGuide} />
            <button className="btn btn-outline" type="button" onClick={() => navigate("/meses-cobranca")}>
              Meses de cobrança
            </button>
            <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void setClubFeeBulk(true)}>
              Incluir clube · {MONTHS[chargeMonth - 1]}
            </button>
            <button
              className="btn btn-outline"
              type="button"
              disabled={busy}
              onClick={() => void setClubFeeBulk(false)}
            >
              Remover clube · {MONTHS[chargeMonth - 1]}
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={() => void notify("charge", undefined, chargeMonth)}
            >
              Cobrar {MONTHS[chargeMonth - 1]}
            </button>
          </div>
        }
      />

      <div className="grid-stats" style={{ marginBottom: 18 }}>
        <StatCard title="Pagas" value={String(summary.paid)} hint={brl(summary.paidAmount)} tone="pos" />
        <StatCard title="Pendentes" value={String(summary.pending)} hint="Ainda no prazo" />
        <StatCard title="Vencidas" value={String(summary.overdue)} hint={`Passou o dia ${dueDay}`} tone="neg" />
        <StatCard title="Em aberto" value={brl(summary.openAmount)} hint="Pendente + vencido" />
      </div>

      <FetchOverlay active={list.loading} label="Atualizando mensalidades…">
        <article className="card">
          <FilterBar>
            <PeriodField year={year} month={month} setYear={setYear} setMonth={setMonth} />
            <label className="field">
              <span>Buscar</span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nome, ramo ou dia de vencimento…"
              />
            </label>
            <label className="field">
              <span>Vence todo dia</span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  inputMode="numeric"
                  min={1}
                  max={31}
                  value={dueDayDraft}
                  onChange={(e) => setDueDayDraft(e.target.value.replace(/\D/g, "").slice(0, 2))}
                  aria-label="Dia de vencimento da mensalidade"
                  style={{ width: 72 }}
                />
                <button
                  className="btn btn-outline"
                  type="button"
                  disabled={busy || Number(dueDayDraft) === dueDay}
                  onClick={() => void saveDueDay()}
                >
                  Aplicar
                </button>
              </span>
            </label>
            <label className="field">
              <span>Ramo</span>
              <SearchableSelect
                value={branch}
                onChange={(value) => setBranch(value as YouthBranchId | "")}
                placeholder="Todos"
                options={[
                  { value: "", label: "Todos" },
                  ...YOUTH_BRANCHES.map((item) => ({ value: item.id, label: item.name })),
                ]}
              />
            </label>
            <label className="field">
              <span>Papel</span>
              <SearchableSelect
                value={roleFilter}
                onChange={(value) => setRoleFilter(value as MemberRole | "")}
                placeholder="Todos"
                options={[
                  { value: "", label: "Todos" },
                  { value: "jovem", label: "Jovem" },
                  { value: "escotista", label: "Escotista" },
                  { value: "dirigente", label: "Dirigente" },
                  { value: "clube", label: "Clube da Flor de Lis" },
                ]}
              />
            </label>
            <label className="field">
              <span>Situação do associado</span>
              <SearchableSelect
                value={statusFilter}
                onChange={(value) => setStatusFilter(value as MemberStatus | "")}
                placeholder="Todas"
                options={[
                  { value: "", label: "Todas" },
                  { value: "active", label: "Ativo" },
                  { value: "inactive", label: "Inativo" },
                ]}
              />
            </label>
          </FilterBar>
          <ListingResults fetching={list.loading} fetchLabel="Atualizando mensalidades…">
            <div className="table-wrap">
              <table className="data fees-grid">
                <thead>
                  <tr>
                    <th className="fees-grid__name">Associado</th>
                    {months.map((month) => (
                      <th
                        key={month}
                        className={`fees-grid__month${year === currentYear && month === currentMonth ? " is-current" : ""}`}
                      >
                        <button type="button" className="fees-grid__month-btn" onClick={() => openMonth(month)}>
                          {MONTHS[month - 1].slice(0, 3)}
                          <small>{MONTHS[month - 1]}</small>
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <AnimatedTableBody
                  emptyColSpan={1 + months.length}
                  emptyMessage="Nenhum associado com mensalidade nesses filtros."
                >
                  {listing.pageRows.map((row, index) => (
                    <AnimatedRow key={row.memberId} index={index} flash={flashId === row.memberId}>
                      <td className="fees-grid__name">
                        <div className="fees-grid__member">
                          <span
                            className="branch-dot"
                            style={{
                              background: YOUTH_BRANCHES.find((item) => item.id === row.branch)?.color ?? "#0c2d6b",
                            }}
                            aria-hidden
                          />
                          <div>
                            <strong>{row.name}</strong>
                            <div>
                              <FeeCategoryBadge profile={row} when={year === currentYear ? undefined : `${year}-11`} />
                            </div>
                            <div className="muted">
                              {BRANCH_LABELS[row.branch]} · {roleLabel(row.role)}
                              {row.feeOverride != null
                                ? row.chiefChild
                                  ? " · valor especial · filho de chefe"
                                  : " · valor especial · irmão no grupo"
                                : ""}{" "}
                              · {brl(row.monthlyFee)}
                              {row.lateFee !== row.monthlyFee ? ` · após dia ${row.dueDay} ${brl(row.lateFee)}` : ""}
                            </div>
                            <div className="muted">
                              Vence todo dia {row.dueDay} · ingresso {formatDate(row.joinedAt)}
                            </div>
                          </div>
                        </div>
                      </td>
                      {row.cells.map((cell) => (
                        <td
                          key={cell.month}
                          className={`fees-grid__month${year === currentYear && cell.month === currentMonth ? " is-current" : ""}`}
                        >
                          <FeeCell
                            cell={cell}
                            onOpen={() => {
                              setPaidAtDraft(todayISO());
                              setMethodDraft("pix");
                              setAlsoSettleIds([]);
                              setPicked({ row, cell });
                            }}
                          />
                        </td>
                      ))}
                    </AnimatedRow>
                  ))}
                </AnimatedTableBody>
              </table>
            </div>
            <Pager
              total={listing.total}
              fromRow={listing.fromRow}
              toRow={listing.toRow}
              pageSize={listing.pageSize}
              currentPage={listing.currentPage}
              pageCount={listing.pageCount}
              onPageSize={listing.setPageSize}
              onPage={listing.setPage}
            />
          </ListingResults>
        </article>
      </FetchOverlay>
      <AnimatePresence>
        {picked && picked.cell.status !== "none" ? (
          <Modal
            title={`${picked.row.name} · ${MONTHS[picked.cell.month - 1]}`}
            onClose={() => {
              setPicked(null);
              setAlsoSettleIds([]);
            }}
          >
            <p className="muted">
              {settlementLabel(picked.cell.status)} · {brl(picked.cell.amount)}
              {picked.cell.dueDate ? ` · vence ${formatDate(picked.cell.dueDate)}` : ""}
            </p>
            <p>
              <FeeCategoryBadge profile={picked.row} when={picked.cell.dueDate} showPeriod />
            </p>
            <p className="muted">
              Taxa do clube neste mês: <strong>{picked.cell.clubFeeIncluded ? "incluída" : "removida"}</strong>
              {picked.row.feeOverride != null
                ? " (valor especial: a taxa do clube não altera o total)"
                : clubFeeHint(picked.row.branch, picked.cell.dueDate)}
            </p>
            <MensalidadeFormulaTable cell={picked.cell} />
            {picked.cell.status === "paid" && (picked.cell.paidAt || picked.cell.method) ? (
              <p className="muted">
                Pago
                {picked.cell.paidAt ? ` em ${formatDate(picked.cell.paidAt)}` : ""}
                {picked.cell.method ? ` · ${methodLabel(picked.cell.method)}` : ""}
              </p>
            ) : null}
            {picked.cell.status === "paid" && picked.cell.transactionId ? (
              <PaidAllocation transactionId={picked.cell.transactionId} />
            ) : null}
            {picked.cell.status !== "paid" ? (
              <>
                <label className="field">
                  <span>Data do pagamento</span>
                  <input type="date" value={paidAtDraft} onChange={(e) => setPaidAtDraft(e.target.value)} />
                </label>
                <label className="field">
                  <span>Meio do pagamento</span>
                  <SearchableSelect
                    value={methodDraft}
                    placeholder="Selecione"
                    onChange={(value) => setMethodDraft((value || "pix") as PaymentMethod)}
                    options={[...PAYMENT_METHOD_OPTIONS]}
                  />
                </label>
                {otherOpenMonths.length ? (
                  <fieldset className="field wide" style={{ border: "none", padding: 0 }}>
                    <legend className="muted" style={{ marginBottom: 8 }}>
                      Baixar também outros meses (adiantamento)
                    </legend>
                    {otherOpenMonths.map((cell) => {
                      const id = cell.transactionId!;
                      const checked = alsoSettleIds.includes(id);
                      return (
                        <label key={id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => toggleAlsoSettle(id, e.target.checked)}
                          />
                          <span>
                            {MONTHS[cell.month - 1]} · {settlementLabel(cell.status)} · {brl(cell.amount)}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null}
                {siblingOpenCells.length ? (
                  <fieldset className="field wide" style={{ border: "none", padding: 0 }}>
                    <legend className="muted" style={{ marginBottom: 8 }}>
                      Baixar também irmão(s) neste mês (mesmo pagamento da família)
                    </legend>
                    {siblingOpenCells.map(({ row, cell }) => {
                      const id = cell.transactionId!;
                      const checked = alsoSettleIds.includes(id);
                      return (
                        <label key={id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => toggleAlsoSettle(id, e.target.checked)}
                          />
                          <span>
                            {row.name} · {settlementLabel(cell.status)} · {brl(cell.amount)}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                ) : null}
              </>
            ) : null}
            {!channels.data?.email && !channels.data?.whatsapp ? (
              <p className="muted">
                Configure MAIL_HOST no .env (ou MAIL_MOCK=1) para disparar cobrança e comprovante.
              </p>
            ) : null}
            <div className="modal-actions">
              <button
                className="btn btn-ghost"
                type="button"
                onClick={() => {
                  setPicked(null);
                  setAlsoSettleIds([]);
                }}
                disabled={busy}
              >
                Fechar
              </button>
              <button
                className="btn btn-outline"
                type="button"
                disabled={busy}
                onClick={() => openMonth(picked.cell.month)}
              >
                Ver no caixa
              </button>
              {picked.cell.status !== "paid" && picked.cell.transactionId ? (
                <button
                  className="btn btn-outline"
                  type="button"
                  disabled={busy || picked.row.branch === "pioneiro" || picked.row.feeOverride != null}
                  onClick={() => void setClubFee(picked.cell.transactionId!, !picked.cell.clubFeeIncluded)}
                >
                  {picked.cell.clubFeeIncluded ? "Remover taxa do clube" : "Incluir taxa do clube"}
                </button>
              ) : null}
              {picked.cell.status === "paid" ? (
                <SubmitButton
                  type="button"
                  busy={busy}
                  busyLabel="Enfileirando…"
                  onClick={() =>
                    picked.cell.transactionId ? void notify("receipt", [picked.cell.transactionId]) : undefined
                  }
                >
                  Enviar comprovante
                </SubmitButton>
              ) : (
                <>
                  <button
                    className="btn btn-outline"
                    type="button"
                    disabled={busy || !picked.cell.transactionId}
                    onClick={() =>
                      picked.cell.transactionId
                        ? void notify("charge", [picked.cell.transactionId], picked.cell.month)
                        : undefined
                    }
                  >
                    Cobrar
                  </button>
                  {picked.cell.lateAmount !== picked.cell.onTimeAmount ? (
                    <>
                      <SubmitButton
                        type="button"
                        busy={busy}
                        busyLabel="Registrando…"
                        disabled={!picked.cell.transactionId || !paidAtDraft}
                        onClick={() => void settle("on_time")}
                      >
                        Pagar pontual{settleExtraLabel("on_time")}
                      </SubmitButton>
                      <SubmitButton
                        type="button"
                        busy={busy}
                        busyLabel="Registrando…"
                        disabled={!picked.cell.transactionId || !paidAtDraft}
                        onClick={() => void settle("late")}
                      >
                        Pagar com atraso{settleExtraLabel("late")}
                      </SubmitButton>
                    </>
                  ) : (
                    <SubmitButton
                      type="button"
                      busy={busy}
                      busyLabel="Registrando…"
                      disabled={!picked.cell.transactionId || !paidAtDraft}
                      onClick={() => void settle("on_time")}
                    >
                      Marcar paga{settleExtraLabel("on_time")}
                    </SubmitButton>
                  )}
                </>
              )}
            </div>
          </Modal>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function FeeCell({ cell, onOpen }: { cell: MensalidadeCell; onOpen: () => void }) {
  if (cell.status === "none") {
    return <span className="muted">—</span>;
  }
  return (
    <button
      type="button"
      className={`fee-cell fee-cell--${cell.status}`}
      title={[
        `${settlementLabel(cell.status)} · vencimento ${formatDate(cell.dueDate ?? "")}${
          cell.clubFeeIncluded ? "" : " · sem taxa do clube"
        }`,
        formulaText(cell),
      ]
        .filter(Boolean)
        .join("\n")}
      onClick={onOpen}
    >
      <Badge kind={cell.status}>{settlementLabel(cell.status)}</Badge>
      <small>{brl(cell.amount)}</small>
      {cell.arrearsInstallment ? <small className="muted">+ dívida {brl(cell.arrearsInstallment)}</small> : null}
      {!cell.clubFeeIncluded ? <small className="muted">sem clube</small> : null}
    </button>
  );
}
