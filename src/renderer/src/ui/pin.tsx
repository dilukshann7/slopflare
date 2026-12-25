import { Pin as PinIcon, PinOff } from 'lucide-react';
import { useAccount } from '../lib/account';
import { isPinned, usePins, without, type Pin } from '../lib/pins';
import { IconButton } from './kit';
import { toast } from './toast';

/** Keeps the open item on the Overview, or takes it away from there. */
export function PinButton({ name, to }: Pin) {
  const account = useAccount();
  const [pins, save] = usePins(account.id);
  const pinned = isPinned(pins, to);
  return (
    <IconButton
      label={pinned ? `Unpin ${name} from the Overview` : `Pin ${name} to the Overview`}
      onClick={() => {
        save(pinned ? without(pins, { name, to }) : [...pins, { name, to }]);
        toast.ok(pinned ? `Unpinned ${name} from the Overview` : `Pinned ${name} to the Overview`);
      }}
    >
      {pinned ? <PinOff size={15} /> : <PinIcon size={15} />}
    </IconButton>
  );
}
