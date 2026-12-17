import type { PageGuideContent } from "@/features/help/types";

export const chargeMonthsGuide: PageGuideContent = {
  id: "charge-months",
  title: "Como usar os meses de cobrança",
  intro: "Aqui você escolhe em quais meses a mensalidade é cobrada. Sem mexer em nada, vale março a novembro.",
  steps: [
    {
      id: "enable",
      title: "Habilitar um mês",
      body: (
        <>
          <p>
            Se as cobranças do ano já foram geradas, habilitar o mês cria a mensalidade dele para todos os associados
            ativos. Se não foram, o mês entra quando você gerar o ano.
          </p>
          <p>
            O valor segue a <strong>Composição da mensalidade</strong>. Nenhuma mensagem é enviada às famílias ao
            habilitar.
          </p>
          <p className="muted">Dezembro, janeiro e fevereiro só podem ser habilitados até o fim do próprio mês.</p>
        </>
      ),
    },
    {
      id: "disable",
      title: "Desabilitar um mês",
      body: (
        <>
          <p>
            As cobranças em aberto do mês vão para a lixeira do Fluxo de caixa. Mensalidades já pagas ficam como estão e
            continuam na grade.
          </p>
          <p>
            Se houver parcela de dívida embutida na mensalidade daquele mês, ela passa para o próximo mês cobrado e o
            acordo termina um mês depois.
          </p>
        </>
      ),
    },
    {
      id: "scope",
      title: "Vale só para aquele ano",
      body: <p>Cada escolha vale para um mês de um ano. No ano seguinte, o padrão volta a ser março a novembro.</p>,
    },
  ],
};
