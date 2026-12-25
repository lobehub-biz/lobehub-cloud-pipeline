import arrowCounterClockwise from '@phosphor-icons/core/assets/regular/arrow-counter-clockwise.svg?raw';
import arrowDown from '@phosphor-icons/core/assets/regular/arrow-down.svg?raw';
import arrowUpRight from '@phosphor-icons/core/assets/regular/arrow-up-right.svg?raw';
import arrowsClockwise from '@phosphor-icons/core/assets/regular/arrows-clockwise.svg?raw';
import caretDown from '@phosphor-icons/core/assets/regular/caret-down.svg?raw';
import caretUp from '@phosphor-icons/core/assets/regular/caret-up.svg?raw';
import circleNotch from '@phosphor-icons/core/assets/regular/circle-notch.svg?raw';
import clockCounterClockwise from '@phosphor-icons/core/assets/regular/clock-counter-clockwise.svg?raw';
import copy from '@phosphor-icons/core/assets/regular/copy.svg?raw';
import dotsThree from '@phosphor-icons/core/assets/regular/dots-three.svg?raw';
import downloadSimple from '@phosphor-icons/core/assets/regular/download-simple.svg?raw';
import gitBranch from '@phosphor-icons/core/assets/regular/git-branch.svg?raw';
import gitPullRequest from '@phosphor-icons/core/assets/regular/git-pull-request.svg?raw';
import link from '@phosphor-icons/core/assets/regular/link.svg?raw';
import list from '@phosphor-icons/core/assets/regular/list.svg?raw';
import magnifyingGlass from '@phosphor-icons/core/assets/regular/magnifying-glass.svg?raw';
import monitor from '@phosphor-icons/core/assets/regular/monitor.svg?raw';
import moon from '@phosphor-icons/core/assets/regular/moon.svg?raw';
import robot from '@phosphor-icons/core/assets/regular/robot.svg?raw';
import stop from '@phosphor-icons/core/assets/regular/stop.svg?raw';
import sun from '@phosphor-icons/core/assets/regular/sun.svg?raw';
import terminalWindow from '@phosphor-icons/core/assets/regular/terminal-window.svg?raw';
import x from '@phosphor-icons/core/assets/regular/x.svg?raw';
import xCircle from '@phosphor-icons/core/assets/regular/x-circle.svg?raw';

/** Phosphor regular, bundled: the product's names for the icons it draws. Only the inner paths are kept. */
const inner = (svg: string) => svg.replace(/^<svg[^>]*>|<\/svg>\s*$/g, '');

export const ICONS = {
  rerun: inner(arrowCounterClockwise),
  rerunAll: inner(arrowsClockwise),
  down: inner(caretDown),
  up: inner(caretUp),
  arrowDown: inner(arrowDown),
  ext: inner(arrowUpRight),
  spinner: inner(circleNotch),
  history: inner(clockCounterClockwise),
  copy: inner(copy),
  more: inner(dotsThree),
  download: inner(downloadSimple),
  branch: inner(gitBranch),
  pr: inner(gitPullRequest),
  link: inner(link),
  list: inner(list),
  search: inner(magnifyingGlass),
  system: inner(monitor),
  dark: inner(moon),
  light: inner(sun),
  bot: inner(robot),
  stop: inner(stop),
  terminal: inner(terminalWindow),
  x: inner(x),
  err: inner(xCircle),
} as const;

export type IconName = keyof typeof ICONS;
