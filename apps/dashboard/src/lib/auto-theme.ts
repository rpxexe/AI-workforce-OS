// Light by day, dark by night, in the visitor's own time zone. A theme picked by hand holds for the rest of that
// day; the next day it follows the clock again. next-themes stores the theme under "theme"; this only decides it.

const DAY_START = 7; // 07:00 local: light from here
const DAY_END = 19; // 19:00 local: dark from here
const MANUAL_KEY = "theme-manual"; // the local date (YYYY-MM-DD) a theme was last picked by hand

export const clockTheme = (date = new Date()) => (date.getHours() >= DAY_START && date.getHours() < DAY_END ? "light" : "dark");

const today = (d = new Date()) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function pickedToday(): boolean {
  try {
    return localStorage.getItem(MANUAL_KEY) === today();
  } catch {
    return false;
  }
}

/** For every control that sets the theme by hand (toggle, command menus). */
export function chooseTheme(setTheme: (theme: string) => void, theme: "light" | "dark") {
  try {
    localStorage.setItem(MANUAL_KEY, today());
  } catch {
    // storage blocked: the clock wins again on the next visit
  }
  setTheme(theme);
}

/**
 * Runs in <head> before next-themes' own script, so the first paint already has the clock's theme (no flash):
 * it writes the theme next-themes then reads. Same rules as above, as plain ES5 text.
 */
export const autoThemeScript = `(function(){try{var d=new Date(),t=d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate();
if(localStorage.getItem("${MANUAL_KEY}")!==t){var h=d.getHours();localStorage.setItem("theme",h>=${DAY_START}&&h<${DAY_END}?"light":"dark");}}catch(e){}})();`;
