# 校园自由飞行

这是没有胜负条件的空白起点。`config.json` 设置出生点、速度和信标位置 `beacon`。删除 `mountCampus` 第三个参数即可得到只有移动、视角、地标定位和返航功能的场景。

参考自定义回调，使用 `scene.add()` 添加实体，`frame(dt)` 按秒更新动画，`flight.trigger()` 进入范围时触发交互。默认示例位于 `plaza`。复制本目录至 `src/games/community/<id>/` 后可直接更换示例。资源约定见 `src/games/campus/README.md`。
