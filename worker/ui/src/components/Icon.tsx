import { ICONS, type IconName } from '../icons';

/** 14px by default; buttons with a label draw it at 13, one step under the text. */
export function Icon(props: { name: IconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      width={props.size ?? 14}
      height={props.size ?? 14}
      aria-hidden="true"
      style={{ flex: 'none' }}
      innerHTML={ICONS[props.name]}
    />
  );
}
