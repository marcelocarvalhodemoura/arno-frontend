import { useState } from "react";
import { AnimatePresence } from "framer-motion";
import { hasRole, type ChargeCalendar, type ChargeMonthChange, type ChargeMonthInfo } from "@/domain";
import { api } from "@/core/http";
import { useAuth } from "@/features/auth";
import { PageGuide, chargeMonthsGuide } from "@/features/help";
import { useToast } from "@/shared/feedback/toast";
import { useFetch } from "@/shared/hooks/use-fetch";
import { brl, formatDate, MONTHS } from "@/shared/lib/format";
import { usePeriod } from "@/shared/lib/period";
import FetchOverlay from "@/shared/ui/FetchOverlay";
import Modal from "@/shared/ui/Modal";
import PageHeader from "@/shared/ui/PageHeader";
import PageLoader from "@/shared/ui/PageLoader";
import SubmitButton from "@/shared/ui/SubmitButton";
import { monthsLabel } from "./charge-months";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** O que a mudança faz, em frases curtas, para conferir antes de confirmar. */
function Effects({ change, extra }: { change: ChargeMonthChange; extra: boolean }) {
  if (change.enabled) {
    return (
      <>
        {change.generated ? (
          <p>
            {change.createdCount ? (
              <>
                Serão criadas <strong>{count(change.createdCount, "cobrança", "cobranças")}</strong> em aberto, no total
                de <strong>{brl(change.createdAmount)}</strong>. Nenhuma mensagem é enviada às famílias agora.
              </>
            ) : (
              "Nenhuma cobrança nova será criada."
            )}
          </p>
        ) : (
          <p>As cobranças deste ano ainda não foram geradas. O mês entra quando você gerar o ano.</p>
        )}
        {change.createdOverdue ? (
          <p className="error">
            O vencimento deste mês já passou: as cobranças entram como vencidas, com o valor de atraso.
          </p>
        ) : null}
        {extra ? (
          <p className="muted">
            O valor segue a Composição da mensalidade. Quem não é sócio do Lindóia já paga, nos outros meses, a diluição
            da taxa do clube de dez/jan/fev. Confira se a taxa deve entrar de novo neste mês.
          </p>
        ) : null}
      </>
    );
  }
  return (
    <>
      <p>
        {change.trashedCount ? (
          <>
            <strong>{count(change.trashedCount, "cobrança em aberto", "cobranças em aberto")}</strong>, no total de{" "}
            <strong>{brl(change.trashedAmount)}</strong>, {change.trashedCount === 1 ? "vai" : "vão"} para a lixeira.
          </>
        ) : (
          "Não há cobranças em aberto neste mês."
        )}
      </p>
      {change.paidCount ? (
        <p>
          {count(change.paidCount, "mensalidade já paga", "mensalidades já pagas")} ({brl(change.paidAmount)}) não{" "}
          {change.paidCount === 1 ? "muda" : "mudam"}. Se for devolver o valor, lance a devolução no Fluxo de caixa.
        </p>
      ) : null}
      {change.movedInstallments ? (
        <p>
          {count(change.movedInstallments, "parcela de dívida embutida passa", "parcelas de dívida embutidas passam")}{" "}
          para o próximo mês cobrado.
        </p>
      ) : null}
    </>
  );
}

export default function ChargeMonthsPage() {
  const toast = useToast();
  const { role } = useAuth();
  const canEdit = hasRole(role, ["admin"]);
  const { year } = usePeriod();
  const list = useFetch<ChargeCalendar>(`/charge-months?year=${year}`);
  const [picked, setPicked] = useState<ChargeMonthInfo | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const preview = useFetch<ChargeMonthChange>(
    picked ? `/charge-months/preview?yearMonth=${picked.yearMonth}&enabled=${!picked.enabled}` : null,
  );
  // Ao trocar de mês, a prévia anterior fica na memória até a nova chegar: só vale a do mês aberto.
  const change =
    picked &&
    preview.data?.yearMonth === picked.yearMonth &&
    preview.data.enabled === !picked.enabled &&
    !preview.loading
      ? preview.data
      : null;

  function open(item: ChargeMonthInfo) {
    setReason("");
    setPicked(item);
  }

  async function save() {
    if (!picked) return;
    setSaving(true);
    try {
      const result = await api<ChargeMonthChange>("/charge-months", {
        method: "PUT",
        body: JSON.stringify({ yearMonth: picked.yearMonth, enabled: !picked.enabled, reason }),
      });
      const label = `${MONTHS[picked.month - 1]}/${year}`;
      const detail = result.enabled
        ? result.createdCount
          ? ` ${count(result.createdCount, "cobrança criada", "cobranças criadas")}.`
          : ""
        : result.trashedCount
          ? ` ${count(result.trashedCount, "cobrança foi", "cobranças foram")} para a lixeira.`
          : "";
      toast.success(`${label} ${result.enabled ? "habilitado" : "desabilitado"}.${detail}`);
      setPicked(null);
      await list.reload();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível alterar o mês");
    } finally {
      setSaving(false);
    }
  }

  if (!list.data) {
    if (list.error) return <p className="error">{list.error}</p>;
    return <PageLoader label="Carregando meses…" />;
  }

  const enabled = list.data.months.filter((item) => item.enabled).map((item) => item.month);
  const pickedLabel = picked ? `${MONTHS[picked.month - 1]} de ${year}` : "";

  return (
    <div>
      <PageHeader
        kicker="Mensalidades"
        title={`Meses de cobrança ${list.data.year}`}
        subtitle={`Cobrança: ${monthsLabel(enabled)}. O padrão é março a novembro.`}
        actions={
          <div className="page-head__actions">
            <PageGuide guide={chargeMonthsGuide} />
          </div>
        }
      />
      {canEdit ? null : <p className="muted">Só a administração pode habilitar ou desabilitar meses.</p>}

      <FetchOverlay active={list.loading} label="Atualizando meses…">
        <div className="charge-months">
          {list.data.months.map((item) => (
            <article key={item.yearMonth} className={`card charge-month${item.enabled ? "" : " is-off"}`}>
              <header>
                <h3>{MONTHS[item.month - 1]}</h3>
                <span className={item.enabled ? "badge badge-paid" : "badge"}>
                  {item.enabled ? "Cobrado" : "Sem cobrança"}
                </span>
              </header>
              {item.paidCount ? (
                <p>
                  {count(item.paidCount, "paga", "pagas")} · {brl(item.paidAmount)}
                </p>
              ) : null}
              {item.openCount ? (
                <p>
                  {item.openCount} em aberto · {brl(item.openAmount)}
                </p>
              ) : null}
              {item.enabled !== item.byDefault && item.changedAt ? (
                <p className="muted">
                  Fora do padrão desde {formatDate(item.changedAt.slice(0, 10))}
                  {item.reason ? ` · ${item.reason}` : ""}
                </p>
              ) : null}
              {canEdit && item.canChange ? (
                <button className="btn btn-outline" type="button" onClick={() => open(item)}>
                  {item.enabled ? "Desabilitar" : "Habilitar"}
                </button>
              ) : null}
            </article>
          ))}
        </div>
      </FetchOverlay>

      <AnimatePresence>
        {picked ? (
          <Modal
            title={`${picked.enabled ? "Desabilitar" : "Habilitar"} ${pickedLabel}`}
            onClose={() => setPicked(null)}
          >
            {change ? (
              <Effects change={change} extra={!picked.byDefault} />
            ) : preview.error ? (
              <p className="error">{preview.error}</p>
            ) : (
              <p className="muted">Calculando o efeito…</p>
            )}
            <label className="field">
              <span>Motivo (opcional)</span>
              <input
                value={reason}
                maxLength={200}
                placeholder="Ex.: aprovado em reunião da diretoria"
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button className="btn btn-ghost" type="button" disabled={saving} onClick={() => setPicked(null)}>
                Cancelar
              </button>
              <SubmitButton
                type="button"
                busy={saving}
                busyLabel="Salvando…"
                disabled={!change}
                onClick={() => void save()}
              >
                {picked.enabled ? "Desabilitar mês" : "Habilitar mês"}
              </SubmitButton>
            </div>
          </Modal>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
