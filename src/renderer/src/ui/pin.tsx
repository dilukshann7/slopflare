import { Pin as PinIcon } from 'lucide-react';
import { useAccount } from '../lib/account';
import { isPinned, usePins, without, type Pin } from '../lib/pins';
import { IconButton } from './kit';
import { toast } from './toast';

type Pins = ReturnType<typeof usePins>;

function Button({ pin, pins: [pins, save] }: { pin: Pin; pins: Pins }) {
  const pinned = isPinned(pins, pin);
  return (
    <IconButton
      className={pinned ? 'icon-btn pin-btn on' : 'icon-btn pin-btn'}
      label={pinned ? `Unpin ${pin.name}` : `Pin ${pin.name} to quick access`}
      onClick={() => {
        save(pinned ? without(pins, pin) : [...pins, pin]);
        toast.ok(pinned ? `${pin.name} is not pinned any more` : `${pin.name} is in your quick access`);
      }}
    >
      <PinIcon size={15} />
    </IconButton>
  );
}

/** Keeps the open page for quick access, or takes it away from there. */
export function PinButton({ pin }: { pin: Pin }) {
  return <Button pin={pin} pins={usePins(useAccount().id)} />;
}

/** The same for one row of a list. The list reads the pins once for all of its rows. */
export const RowPin = Button;
