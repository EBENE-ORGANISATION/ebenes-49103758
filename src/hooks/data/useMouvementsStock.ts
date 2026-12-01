/**
 * useMouvementsStock — Hook TanStack Query pour les mouvements de stock.
 * Charge TOUS les mouvements de la société, groupés par moisKey.
 */
import { useQuery } from "@tanstack/react-query";
import { mouvementsStock as repo } from "@/data/mouvementsStock.repo";
import type { MouvementStock } from "@/types/ebene";

export const QK_MOUVEMENTS_STOCK = (societeId: string | null) =>
  ["mouvements_stock", societeId] as const;

export const useMouvementsStock = (societeId: string | null) => {
  const query = useQuery({
    queryKey: QK_MOUVEMENTS_STOCK(societeId),
    queryFn: () => (societeId ? repo.listAll(societeId) : {}),
    enabled: !!societeId,
    staleTime: 30_000,
  });

  return {
    /** Record<moisKey, MouvementStock[]> pour toute la société. */
    mouvementsStock: query.data ?? ({} as Record<string, MouvementStock[]>),
    isLoading: query.isLoading,
  };
};
