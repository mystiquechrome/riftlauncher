package app.rift.companion.ui;

import app.rift.companion.state.CompanionState;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.network.chat.Component;

import java.util.ArrayList;
import java.util.List;

final class ChatMessageActions {
    private static final int BUTTON_SIZE = 13;
    private static final int ICON_SIZE = 9;
    private static final int GAP = 2;
    private static final int MENU_ROW_HEIGHT = 17;
    private static final int MENU_PADDING = 4;
    private static final String CONFIRM_DELETE = "riftcompanion.confirm.click_again";

    record Target(String peerId, CompanionState.ChatMessage message, int x, int y, int width, int height) {
        boolean contains(double mx, double my) {
            return mx >= x && mx < x + width && my >= y && my < y + height;
        }
    }

    record Hover(String messageId, boolean expanded) {}
    record Menu(String messageId, int x, int y) {}

    private record Box(int x, int y, int width, int height) {
        boolean contains(int mx, int my) {
            return mx >= x && mx < x + width && my >= y && my < y + height;
        }

        Box enclosing(Box other) {
            int left = Math.min(x, other.x);
            int top = Math.min(y, other.y);
            int right = Math.max(x + width, other.x + other.width);
            int bottom = Math.max(y + height, other.y + other.height);
            return new Box(left, top, right - left, bottom - top);
        }
    }

    private record Action(RiftIcons.Icon icon, String labelKey, boolean active, boolean danger, Runnable run) {
        Action(RiftIcons.Icon icon, String labelKey, Runnable run) {
            this(icon, labelKey, false, false, run);
        }
    }

    private ChatMessageActions() {}

    static void renderHover(HubContext ctx, GuiGraphicsExtractor g, int mx, int my,
                            int left, int top, int right, int bottom) {
        Hover previous = ctx.chatMessageHover;
        ctx.chatMessageHover = null;
        if (ctx.hasOpenOverlay() || ctx.draggingScrollbarId != null) return;

        if (previous != null) {
            Target target = findTarget(ctx, previous.messageId());
            if (target != null) {
                Box trigger = triggerBox(target, left, top, right, bottom);
                boolean onTrigger = trigger.contains(mx, my);
                if (onTrigger || previous.expanded()) {
                    List<Action> actions = actionsFor(ctx, target, trigger.x(), trigger.y());
                    Box toolbar = toolbarBox(target, trigger, actions.size(), left, top, right, bottom);
                    if (onTrigger || toolbar.enclosing(trigger).contains(mx, my)) {
                        renderToolbar(ctx, g, toolbar, actions, mx, my);
                        renderTrigger(ctx, g, target, trigger, true, mx, my);
                        return;
                    }
                }

                // Keep the trigger visible while the pointer crosses the gap from the bubble.
                Box bubble = new Box(target.x(), target.y(), target.width(), target.height());
                if (bubble.enclosing(trigger).contains(mx, my) && !target.contains(mx, my)) {
                    renderTrigger(ctx, g, target, trigger, false, mx, my);
                    return;
                }
            }
        }

        Target target = targetAt(ctx, mx, my);
        if (target != null) {
            renderTrigger(ctx, g, target, triggerBox(target, left, top, right, bottom), false, mx, my);
        }
    }

    private static Box triggerBox(Target target, int left, int top, int right, int bottom) {
        int x = target.message().isMine() ? target.x() - GAP - BUTTON_SIZE : target.x() + target.width() + GAP;
        int y = target.y() + (target.height() - BUTTON_SIZE) / 2;
        return new Box(Math.clamp(x, left, right - BUTTON_SIZE),
                Math.clamp(y, top, bottom - BUTTON_SIZE), BUTTON_SIZE, BUTTON_SIZE);
    }

    private static Box toolbarBox(Target target, Box trigger, int count, int left, int top, int right, int bottom) {
        int width = count * BUTTON_SIZE;
        int x = target.message().isMine() ? trigger.x() - GAP - width : trigger.x() + BUTTON_SIZE + GAP;
        if (x >= left && x + width <= right) {
            return new Box(x, trigger.y(), width, BUTTON_SIZE);
        }

        // Wide messages can leave too little room for a row of actions beside the bubble.
        int above = trigger.y() - GAP - BUTTON_SIZE;
        int y = above >= top ? above : Math.min(trigger.y() + BUTTON_SIZE + GAP, bottom - BUTTON_SIZE);
        return new Box(Math.clamp(x, left, Math.max(left, right - width)), y, width, BUTTON_SIZE);
    }

    private static void renderTrigger(HubContext ctx, GuiGraphicsExtractor g, Target target, Box trigger,
                                      boolean expanded, int mx, int my) {
        ctx.chatMessageHover = new Hover(target.message().id(), expanded);
        boolean hovered = trigger.contains(mx, my);
        RiftUiTextures.drawPanel(g, trigger.x(), trigger.y(), BUTTON_SIZE, BUTTON_SIZE,
                expanded || hovered ? RiftUiTextures.BG_SELECTED : RiftUiTextures.BG_ELEVATED,
                RiftUiTextures.BORDER_DEFAULT);
        RiftIcons.drawCentered(g, RiftIcons.Icon.MORE, trigger.x(), trigger.y(), BUTTON_SIZE, BUTTON_SIZE, ICON_SIZE,
                expanded || hovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_MUTED);
        ctx.dynamicHitRects.add(new HubContext.HitRect(trigger.x(), trigger.y(), BUTTON_SIZE, BUTTON_SIZE,
                () -> ctx.chatMessageHover = new Hover(target.message().id(), true)));
    }

    private static void renderToolbar(HubContext ctx, GuiGraphicsExtractor g, Box toolbar,
                                      List<Action> actions, int mx, int my) {
        RiftUiTextures.drawPanel(g, toolbar.x(), toolbar.y(), toolbar.width(), toolbar.height(),
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int x = toolbar.x();
        for (Action action : actions) {
            boolean hovered = ctx.isInRect(mx, my, x, toolbar.y(), BUTTON_SIZE, BUTTON_SIZE);
            drawItemBackground(g, action, x, toolbar.y(), BUTTON_SIZE, BUTTON_SIZE, hovered);
            RiftIcons.drawCentered(g, action.icon(), x, toolbar.y(), BUTTON_SIZE, BUTTON_SIZE, ICON_SIZE,
                    actionColor(ctx, action, hovered));
            if (hovered) ctx.pendingTooltip = Component.translatable(action.labelKey());
            ctx.dynamicHitRects.add(new HubContext.HitRect(x, toolbar.y(), BUTTON_SIZE, BUTTON_SIZE,
                    () -> run(ctx, action)));
            x += BUTTON_SIZE;
        }
    }

    static boolean rightClick(HubContext ctx, double x, double y) {
        boolean menuOpen = ctx.chatMessageMenu != null;
        if (!menuOpen && ctx.hasOpenOverlay()) return false;
        if (menuOpen && x >= ctx.popoverX && x < ctx.popoverX + ctx.popoverW
                && y >= ctx.popoverY && y < ctx.popoverY + ctx.popoverH) {
            return true;
        }

        Target target = targetAt(ctx, x, y);
        if (menuOpen || target != null) ctx.closePopovers();
        if (target == null) return menuOpen;

        ctx.chatMessageMenu = new Menu(target.message().id(), (int) x, (int) y);
        ctx.popoverW = 0;
        ctx.popoverH = 0;
        ctx.popoverHitRects.clear();
        return true;
    }

    static void renderMenu(HubContext ctx, GuiGraphicsExtractor g, int mx, int my) {
        Menu menu = ctx.chatMessageMenu;
        Target target = findTarget(ctx, menu.messageId());
        if (target == null) {
            ctx.closePopovers();
            return;
        }

        Font font = ctx.font();
        List<Action> actions = actionsFor(ctx, target, menu.x(), menu.y());
        int textWidth = 0;
        for (Action action : actions) {
            textWidth = Math.max(textWidth, font.width(Component.translatable(action.labelKey())));
        }

        int right = ctx.mainX + ctx.mainW - MENU_PADDING;
        int bottom = ctx.islandY + ctx.islandH - MENU_PADDING;
        ctx.popoverW = Math.min(ctx.mainW - 2 * MENU_PADDING, Math.max(100, textWidth + 32));
        ctx.popoverH = actions.size() * MENU_ROW_HEIGHT + 2 * MENU_PADDING;
        ctx.popoverX = Math.clamp(menu.x(), ctx.mainX + MENU_PADDING, right - ctx.popoverW);
        int y = menu.y() + ctx.popoverH <= bottom ? menu.y() : menu.y() - ctx.popoverH;
        ctx.popoverY = Math.clamp(y, ctx.islandY + MENU_PADDING, bottom - ctx.popoverH);

        RiftUiTextures.drawWindowShadow(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH);
        RiftUiTextures.drawPanel(g, ctx.popoverX, ctx.popoverY, ctx.popoverW, ctx.popoverH,
                RiftUiTextures.BG_ELEVATED, RiftUiTextures.BORDER_DEFAULT);

        int rowX = ctx.popoverX + MENU_PADDING;
        int rowY = ctx.popoverY + MENU_PADDING;
        int rowWidth = ctx.popoverW - 2 * MENU_PADDING;
        for (Action action : actions) {
            boolean hovered = ctx.isInRect(mx, my, rowX, rowY, rowWidth, MENU_ROW_HEIGHT);
            drawItemBackground(g, action, rowX, rowY, rowWidth, MENU_ROW_HEIGHT, hovered);
            int color = actionColor(ctx, action, hovered);
            RiftIcons.drawCentered(g, action.icon(), rowX + 3, rowY, MENU_ROW_HEIGHT, MENU_ROW_HEIGHT, ICON_SIZE, color);
            String label = Component.translatable(action.labelKey()).getString();
            g.text(font, font.plainSubstrByWidth(label, rowWidth - 26), rowX + 23,
                    RiftUiTextures.centerTextY(rowY, MENU_ROW_HEIGHT), color, false);
            ctx.popoverHitRects.add(new HubContext.HitRect(rowX, rowY, rowWidth, MENU_ROW_HEIGHT,
                    () -> run(ctx, action)));
            rowY += MENU_ROW_HEIGHT;
        }
    }

    private static void drawItemBackground(GuiGraphicsExtractor g, Action action,
                                           int x, int y, int width, int height, boolean hovered) {
        if (action.danger() && hovered) {
            RiftUiTextures.drawRect(g, x, y, width, height, RiftUiTextures.withAlpha(RiftUiTextures.COLOR_DANGER, 0x55));
        } else if (hovered || action.active()) {
            RiftUiTextures.drawRect(g, x, y, width, height, RiftUiTextures.BG_SELECTED);
        }
    }

    private static int actionColor(HubContext ctx, Action action, boolean hovered) {
        if (action.danger()) return RiftUiTextures.COLOR_DND;
        if (action.active()) return ctx.state.getAccentArgb();
        return hovered ? RiftUiTextures.TEXT_PRIMARY : RiftUiTextures.TEXT_SECONDARY;
    }

    private static List<Action> actionsFor(HubContext ctx, Target target, int anchorX, int anchorY) {
        CompanionState.ChatMessage message = target.message();
        String id = message.id();
        boolean pinned = id.equals(ctx.state.getPinnedMessageId(target.peerId()));
        List<Action> actions = new ArrayList<>(7);
        actions.add(new Action(RiftIcons.Icon.SMILE, "riftcompanion.chats.react", () -> {
            ctx.closePopovers();
            ctx.reactionPickerMsgId = id;
            ctx.popoverX = anchorX;
            ctx.popoverY = Math.max(ctx.islandY + 4, anchorY - 24);
        }));
        actions.add(new Action(RiftIcons.Icon.REPLY, "riftcompanion.chats.reply", () -> {
            ctx.editingMessageId = null;
            ctx.replyToMessageId = id;
            if (ctx.chatInputBox != null) ctx.screen.setFocused(ctx.chatInputBox);
        }));
        actions.add(new Action(RiftIcons.Icon.PIN, pinned ? "riftcompanion.chats.unpin" : "riftcompanion.chats.pin",
                pinned, false, () -> {
            if (ctx.requireConnected()) ctx.ipc.togglePinMessage(target.peerId(), id);
        }));
        actions.add(new Action(RiftIcons.Icon.SHARE, "riftcompanion.chats.forward", () -> {
            if (ctx.requireConnected()) ctx.openForwardMessagePicker(message);
        }));
        if (message.text() != null && !message.text().isBlank()) {
            actions.add(new Action(RiftIcons.Icon.COPY, "riftcompanion.chats.copy",
                    () -> ctx.copyToClipboard(message.text(), "riftcompanion.chats.copied")));
            if (message.isMine()) {
                actions.add(new Action(RiftIcons.Icon.PENCIL, "riftcompanion.chats.edit",
                        () -> ChatView.startEditingMessage(ctx, message)));
            }
        }
        if (message.isMine()) {
            String key = "del_msg:" + id;
            boolean armed = ctx.isMorphArmed(key);
            actions.add(new Action(armed ? RiftIcons.Icon.CHECK : RiftIcons.Icon.TRASH,
                    armed ? CONFIRM_DELETE : "riftcompanion.chats.delete", false, true, () -> {
                if (ctx.requireConnected()) {
                    ctx.triggerMorphOrRun(key, () -> {
                        ctx.closePopovers();
                        ctx.ipc.deleteMessage(id);
                    });
                }
            }));
        }
        return actions;
    }

    private static void run(HubContext ctx, Action action) {
        ctx.playClick();
        if (!action.danger() && ctx.chatMessageMenu != null) ctx.closePopovers();
        action.run().run();
    }

    private static Target findTarget(HubContext ctx, String id) {
        for (Target target : ctx.chatMessageTargets) {
            if (target.message().id().equals(id)) return target;
        }
        return null;
    }

    private static Target targetAt(HubContext ctx, double x, double y) {
        for (Target target : ctx.chatMessageTargets) {
            if (target.contains(x, y)) return target;
        }
        return null;
    }
}
