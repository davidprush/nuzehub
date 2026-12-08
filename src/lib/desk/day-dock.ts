/**
 * 1.2.14: what the slim Day dock shows for tasks. 1.2.13 said "Tasks 0/2" but showed one title; now the line is the
 * first open task plus "+N more" for the other open ones, and the tooltip lists every open task.
 */
export function dayDockTasks(tasks: { title: string; done: boolean }[]) {
  const open = tasks.filter((task) => !task.done);
  return {
    total: tasks.length,
    done: tasks.length - open.length,
    first: open[0]?.title ?? null,
    more: Math.max(0, open.length - 1),
    titles: open.map((task) => task.title),
  };
}
