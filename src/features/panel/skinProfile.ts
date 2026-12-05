import { useQuery, useQueryClient } from "@tanstack/react-query";
import { riftApi } from "@/shared/api/rift";
import type { Account, SkinEntry, SkinProfileState } from "@/shared/types";

export function useSkinProfile(account: Account | null) {
  const queryClient = useQueryClient();
  const queryKey = ["skins-profile", account?.id ?? null] as const;

  return useQuery({
    queryKey,
    enabled: Boolean(account),
    networkMode: "always",
    staleTime: 1000 * 60 * 5,
    queryFn: async () => {
      if (!account) throw new Error("Account not found");

      // Show saved textures while Minecraft Services refreshes the profile.
      if (account.kind === "microsoft" && !queryClient.getQueryData(queryKey)) {
        const skins = await riftApi.listSkinHistory(account.id).catch(() => []);
        if (skins.length > 0) {
          queryClient.setQueryData<SkinProfileState>(queryKey, (previous) =>
            previous ?? { account, skins, capes: [], syncedFromMojang: false }
          );
        }
      }

      return riftApi.syncAccountSkins(account.id);
    },
  });
}

export function getSkinDisplayName(skin: SkinEntry, username: string, fromProfile: string) {
  return skin.source === "mojang" && skin.name.toLowerCase() === username.toLowerCase()
    ? fromProfile
    : skin.name;
}
