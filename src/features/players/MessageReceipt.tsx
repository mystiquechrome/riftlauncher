import { useT } from "@/app/store";
import { Check, CheckCheck, Clock } from "@/shared/ui/icons";
import type { DirectMessage } from "./types";

export function MessageReceipt({ message }: { message: DirectMessage }) {
  const { t } = useT();
  const pending = message.clientKey === message.id;
  const read = !pending && message.read;
  const label = t(pending ? "playersChatSending" : read ? "playersChatRead" : "playersChatSent");
  const Icon = pending ? Clock : read ? CheckCheck : Check;

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 ${read ? "text-receipt-read" : "text-(color:--text-muted)"}`}
    >
      <Icon aria-hidden="true" className={read ? "size-3.5" : "size-3"} />
    </span>
  );
}
