# tasks: 插件实例懒加载

- [x] T1 调研 pi 就绪状态链（Kotlin PiProcessManager → pi-state → web piStatus）与 init 阻塞点（结论见 spec §2）。
- [x] T2 vitest 先红：新增「init 在第一个 pi RPC 前已 ready」断言，确认改前为红。
- [x] T3 实现 D1：拆 store.init() 时序，ready 提到 pi 依赖读之前。
- [x] T4 vitest 转绿 + 全量 vitest 通过。
- [x] T5 typecheck 通过。
- [x] T6 playwright：新增 lazy-load.spec.ts（真点击），仅跑该文件，全绿。
- [x] T7 changelog 碎片（两行，中前英后）。
- [x] T8 conventional commit（提交到 feat/plugin-lazy-load，不 push）。
- [ ] T9 回传：文件清单 / 真实输出 / 取舍 / 需真机确认项 / 风险。
