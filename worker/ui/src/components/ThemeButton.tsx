import { appearance, APPEARANCE_NAMES, cycleAppearance } from '../theme';
import { Button } from './Button';

export function ThemeButton() {
  return <Button variant="ghost" icon={appearance()} label={`外观：${APPEARANCE_NAMES[appearance()]}（⇧D 切换）`} onClick={cycleAppearance} />;
}
