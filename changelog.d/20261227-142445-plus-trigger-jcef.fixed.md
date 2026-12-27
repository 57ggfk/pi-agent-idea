真机按 `+` 偶发不弹出菜单、且占位文字不消除的问题已修复：`+` 触发后保留在输入框，Esc 或点外面关闭菜单仍可见，执行菜单项或子菜单项时才替换为指令；同时拦截 JCEF 补发的重复字符并隐藏内联建议。
Fixed the intermittent real-IDE `+` menu failure and lingering placeholder: keep `+` visible until a menu or submenu item runs, ignore JCEF's duplicate `+` input, and hide the inline suggestion on open.
