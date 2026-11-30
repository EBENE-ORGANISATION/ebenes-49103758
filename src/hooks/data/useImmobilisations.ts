/**
 * useImmobilisations — Hook TanStack Query pour les immobilisations.
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { immobilisations as repo } from "@/data/immobilisations.repo";

export const QK_IMMOBILISATIONS = (societeId: string | null) =>
  ["immobilisations", societeId] as const;

export const useImmobilisations = (societeId: string | null) => {
  const qc = useQueryClient();
  const invalidate = () =>
    qc.invalidateQueries({ queryKey: QK_IMMOBILISATIONS(societeId) });

  const query = useQuery({
    queryKey: QK_IMMOBILISATIONS(societeId),
    queryFn: () => (societeId ? repo.list(societeId) : []),
    enabled: !!societeId,
    staleTime: 120_000, // 2 min — les immos changent rarement
  });

  const removeMutation = useMutation({
    mutationFn: (id: number) => repo.remove(id, societeId!),
    onSuccess: invalidate,
  });

  return {
    immobilisations: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    removeImmobilisation: (id: number) => removeMutation.mutateAsync(id),
    mutations: { remove: removeMutation },
  };
};
