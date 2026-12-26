<template>
  <div
    class="orb-room-list room-sidebar"
    :class="{
      'bg-theme-bg-secondary flex flex-col min-h-0': !isMobileView,
      'flex-1 flex flex-col min-h-0 bg-theme-bg-primary': isMobileView,
      'fixed lg:relative inset-y-0 left-0 z-40 transform -translate-x-full lg:translate-x-0 transition-transform duration-300':
        !isMobileView,
      'translate-x-0': !isHidden && !isMobileView,
    }">
    <!-- Header: the server / direct messages tabs, or the brand and who is
         around when there are no direct messages to switch to -->
    <div
      v-if="showHomeSwitch"
      class="orb-pane-header flex items-stretch border-b border-theme-border flex-shrink-0"
      :class="isMobileView ? 'h-16 pl-2 pr-16' : 'h-16 px-2'"
      role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="dmStore.home === 'server'"
        class="home-tab"
        :class="dmStore.home === 'server' ? 'home-tab-active' : 'home-tab-idle'"
        data-testid="sidebar-home-server"
        @click="dmStore.showHome('server')">
        <img src="/orbital-icon.png" alt="" class="w-6 h-6 rounded-md flex-shrink-0" />
        <span class="truncate">Server</span>
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="dmStore.home === 'dms'"
        class="home-tab"
        :class="dmStore.home === 'dms' ? 'home-tab-active' : 'home-tab-idle'"
        data-testid="sidebar-home-dms"
        @click="dmStore.showHome('dms')">
        <span class="relative flex-shrink-0">
          <img src="/orbital-text-128.png" alt="" class="block w-6 h-6" />
          <span
            v-if="dmUnread && dmStore.home !== 'dms'"
            class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-theme-danger-fill ring-2 ring-theme-bg-secondary"
            data-testid="sidebar-dms-unread" />
        </span>
        <span class="truncate">DMs</span>
      </button>
    </div>
    <div
      v-else
      class="orb-pane-header flex items-center gap-3"
      :class="isMobileView ? 'p-4 pr-16' : 'hidden lg:flex h-16 px-4 border-b border-theme-border'">
      <img
        src="/orbital-icon.png"
        alt=""
        class="flex-shrink-0 rounded-lg"
        :class="isMobileView ? 'w-10 h-10' : 'w-8 h-8'" />

      <div class="min-w-0">
        <h2
          class="font-semibold text-theme-text-primary leading-tight"
          :class="isMobileView ? 'text-xl' : 'text-base'">
          Orbital
        </h2>
        <p
          v-if="connectionVisible"
          class="text-xs truncate flex items-center gap-1.5"
          :class="connectionShown === 'offline' ? 'text-theme-warning' : 'text-theme-text-muted'"
          data-testid="sidebar-connection-status">
          <span
            v-if="connectionShown === 'connecting'"
            class="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin flex-shrink-0" />
          <span
            v-else
            class="w-1.5 h-1.5 rounded-full bg-theme-warning animate-pulse flex-shrink-0" />
          {{ connectionLabel }}
        </p>
        <p
          v-else
          class="text-xs text-theme-text-muted truncate"
          data-testid="sidebar-presence-summary">
          {{ presenceSummary }}
        </p>
      </div>
    </div>

    <!-- With the tabs there is no brand line: a lost connection shows here -->
    <p
      v-if="showHomeSwitch && connectionVisible"
      class="px-4 py-1.5 text-xs truncate flex items-center gap-1.5 border-b border-theme-border"
      :class="connectionShown === 'offline' ? 'text-theme-warning' : 'text-theme-text-muted'"
      data-testid="sidebar-connection-status">
      <span
        v-if="connectionShown === 'connecting'"
        class="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin flex-shrink-0" />
      <span v-else class="w-1.5 h-1.5 rounded-full bg-theme-warning animate-pulse flex-shrink-0" />
      {{ connectionLabel }}
    </p>

    <DirectMessageList
      v-if="showHomeSwitch && dmStore.home === 'dms'"
      class="flex-1 overflow-y-auto min-h-0"
      :is-mobile-view="isMobileView"
      @room-selected="$emit('room-selected', $event)" />

    <!-- Room Categories and List -->
    <div v-else class="flex-1 overflow-y-auto min-h-0">
      <!-- Drop zone before first category -->
      <div
        v-if="draggedCategory"
        class="h-2 rounded transition-all duration-200"
        :class="{
          'bg-theme-accent/50 h-4': activeCategoryDropZone?.position === 'before-first',
        }"
        @dragover.prevent="handleCategoryDropZoneDragOver($event, 'before-first')"
        @drop="handleCategoryDropZoneDrop($event, 0)" />

      <template v-for="(category, categoryIndex) in categorizedRooms" :key="category.id">
        <div class="mb-4">
          <div class="px-2 py-1">
            <div
              class="orb-category w-full flex items-center justify-between px-2 py-1 text-xs font-medium text-theme-text-muted hover:text-theme-text-primary transition-colors duration-200 cursor-pointer group"
              :class="{
                'ring-2 ring-theme-accent ring-offset-2 ring-offset-theme-bg-primary':
                  draggedCategory && draggedCategory.id === category.id,
                'touch-category': isMobileView,
              }"
              :data-testid="`category-header-${category.name}`"
              v-bind="isDraggable ? { draggable: true } : {}"
              @click="toggleCategory(category.name)"
              @click.capture="categoryLongPress.onClickCapture"
              @pointerdown="onCategoryPointerdown($event, category)"
              @pointermove="categoryLongPress.onPointermove"
              @pointerup="categoryLongPress.onPointerup"
              @pointercancel="categoryLongPress.onPointercancel"
              @contextmenu.prevent="showContextMenu($event, category)"
              @dragstart="handleCategoryDragStart($event, category)"
              @dragend="handleCategoryDragEnd">
              <span>{{ category.name }}</span>

              <div class="flex items-center gap-1">
                <PhDotsThree
                  class="w-4 h-4 transition-opacity"
                  :class="isMobileView ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  :data-testid="`category-menu-${category.name}`"
                  @click.stop="showContextMenu($event, category)" />

                <PhCaretDown
                  class="w-3 h-3 transition-transform duration-200"
                  :class="{
                    'rotate-180': expandedCategories.has(category.name),
                  }" />
              </div>
            </div>
          </div>

          <div v-show="expandedCategories.has(category.name)" class="px-2">
            <!-- Drop zone before first room -->
            <div
              v-if="draggedRoom"
              class="h-2 rounded transition-all duration-200"
              :class="{
                'bg-theme-accent-hover/50 h-8':
                  activeDropZone?.categoryId === category.id &&
                  activeDropZone?.position === 'before-first',
              }"
              @dragover.prevent="handleDropZoneDragOver($event, category.id, 'before-first')"
              @drop="handleDropZoneDrop($event, category.id, 0)" />

            <template v-for="(room, index) in category.rooms" :key="room.id">
              <RoomCard
                :room="room"
                :is-active="isRoomHighlighted(room)"
                :is-unread="room.type === 'text' && textChatStore.isUnread(room.id)"
                :notify-mode="room.type === 'text' ? textNotifyStore.modeOf(room.id) : 'all'"
                :mention-count="room.type === 'text' ? textNotifyStore.mentionCount(room.id) : 0"
                :is-dragging="draggedRoom?.id === room.id"
                :is-draggable="isDraggable"
                :is-locked="isRoomLocked(room)"
                :touch-actions="isMobileView"
                @click="handleRoomClick(room)"
                @show-context-menu="showRoomContextMenu"
                @long-press="openRoomSheet"
                @dragstart="handleDragStart($event, room, category.id)"
                @dragend="handleDragEnd" />

              <!-- Drop zone between rooms -->
              <div
                v-if="draggedRoom && index < category.rooms.length - 1"
                class="h-2 rounded transition-all duration-200"
                :class="{
                  'bg-theme-accent-hover/50 h-8':
                    activeDropZone?.categoryId === category.id &&
                    activeDropZone?.position === index,
                }"
                @dragover.prevent="handleDropZoneDragOver($event, category.id, index)"
                @drop="handleDropZoneDrop($event, category.id, index + 1)" />
            </template>

            <!-- Drop zone after last room -->
            <div
              v-if="draggedRoom"
              class="h-2 rounded transition-all duration-200"
              :class="{
                'bg-theme-accent-hover/50 h-8':
                  activeDropZone?.categoryId === category.id &&
                  activeDropZone?.position === 'after-last',
              }"
              @dragover.prevent="handleDropZoneDragOver($event, category.id, 'after-last')"
              @drop="handleDropZoneDrop($event, category.id, category.rooms.length)" />

            <!-- Drop zone at the end of category -->
            <div
              v-if="draggedRoom && draggedRoom.category !== category.id"
              class="h-8 rounded-lg border-2 border-dashed border-theme-accent bg-theme-accent-hover/10 flex items-center justify-center text-xs text-theme-text-link"
              @dragover.prevent="handleCategoryDragOver($event, category.id)"
              @drop="handleCategoryDrop($event, category.id)">
              Drop here to move to {{ category.name }}
            </div>
          </div>
        </div>

        <!-- Drop zone between categories -->
        <div
          v-if="draggedCategory && categoryIndex < categorizedRooms.length - 1"
          class="h-2 rounded transition-all duration-200"
          :class="{
            'bg-theme-accent/50 h-4': activeCategoryDropZone?.position === categoryIndex,
          }"
          @dragover.prevent="handleCategoryDropZoneDragOver($event, categoryIndex)"
          @drop="handleCategoryDropZoneDrop($event, categoryIndex + 1)" />
      </template>

      <!-- Drop zone after last category -->
      <div
        v-if="draggedCategory"
        class="h-2 rounded transition-all duration-200"
        :class="{
          'bg-theme-accent/50 h-4': activeCategoryDropZone?.position === 'after-last',
        }"
        @dragover.prevent="handleCategoryDropZoneDragOver($event, 'after-last')"
        @drop="handleCategoryDropZoneDrop($event, categorizedRooms.length)" />
    </div>

    <!-- Orbital Wrapped: year-end stats, desktop only (stores/wrapped.ts) -->
    <div v-if="showWrapped" class="p-3 border-t border-theme-border">
      <button
        type="button"
        data-testid="wrapped-open"
        class="orb-button orb-button-secondary w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-theme-bg-tertiary hover:bg-theme-bg-hover text-theme-text-primary text-sm font-medium transition-colors duration-200"
        @click="wrappedStore.openDeck()">
        <PhPlanet class="w-5 h-5 text-theme-text-link flex-shrink-0" />
        <span class="truncate">Your {{ wrappedStore.view?.year }} Wrapped</span>
      </button>
    </div>

    <!-- Create Room Button - only with manage_rooms somewhere -->
    <div
      v-if="canCreateRooms && !(showHomeSwitch && dmStore.home === 'dms')"
      class="p-3"
      :class="{
        'border-t border-theme-border': !isMobileView && !showWrapped,
        'pt-0': showWrapped,
        'pb-0': isMobileView,
      }">
      <button
        type="button"
        data-testid="create-room-sidebar"
        class="orb-button orb-button-primary w-full flex items-center justify-center px-3 py-2 bg-theme-accent hover:bg-theme-accent-hover rounded-lg transition-colors duration-200"
        @click="$emit('create-room')">
        <PhPlus class="w-4 h-4 mr-2 text-theme-text-on-accent" />

        <span class="text-sm font-medium text-theme-text-on-accent">Create Room</span>
      </button>
    </div>

    <!-- Category Context Menu (desktop; mobile uses the action sheet below) -->
    <div
      v-if="contextMenu.visible && !isMobileView"
      class="orb-menu fixed bg-theme-bg-secondary border border-theme-border rounded-lg shadow-xl z-[9999] py-1 min-w-[160px]"
      :style="{ top: contextMenu.y + 'px', left: contextMenu.x + 'px' }"
      @click.stop>
      <button
        v-if="canManageContextCategory"
        type="button"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleCreateRoomInCategory">
        <div class="flex items-center gap-2">
          <PhPlus class="w-4 h-4" />

          <span>Create Room</span>
        </div>
      </button>

      <button
        v-if="canManageContextCategory"
        type="button"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleRenameCategory">
        <div class="flex items-center gap-2">
          <PhPencil class="w-4 h-4" />

          <span>Rename</span>
        </div>
      </button>

      <button
        v-if="canEditContextCategoryPermissions"
        type="button"
        data-testid="context-category-permissions"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleCategoryPermissions">
        <div class="flex items-center gap-2">
          <PhShieldCheck class="w-4 h-4" />

          <span>Permissions</span>
        </div>
      </button>

      <div v-if="canManageContextCategory" class="border-t border-theme-border my-1"></div>

      <button
        v-if="canManageContextCategory"
        type="button"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-danger hover:bg-theme-bg-hover hover:text-theme-danger transition-colors"
        data-danger
        @click="handleDeleteCategory">
        <div class="flex items-center gap-2">
          <PhTrash class="w-4 h-4" />

          <span>Delete</span>
        </div>
      </button>

      <div v-if="!canManageContextCategory" class="px-4 py-2 text-sm text-theme-text-muted">
        No actions available
      </div>
    </div>

    <!-- Room Context Menu (desktop; mobile uses the action sheet below) -->
    <div
      v-if="roomContextMenu.visible && !isMobileView"
      class="orb-menu fixed bg-theme-bg-secondary border border-theme-border rounded-lg shadow-xl z-[9999] py-1 min-w-[200px]"
      :style="{ top: roomContextMenu.y + 'px', left: roomContextMenu.x + 'px' }"
      @click.stop>
      <!-- Text channel: read state and notifications (any viewer) -->
      <template v-if="contextTextRoomId">
        <button
          v-if="textChatStore.isUnread(contextTextRoomId)"
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
          data-testid="context-mark-read"
          @click="markContextRoomRead">
          <div class="flex items-center gap-2">
            <PhChecks class="w-4 h-4" />
            <span>Mark as read</span>
          </div>
        </button>
        <button
          v-if="textNotifyStore.isMuted(contextTextRoomId)"
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
          data-testid="context-unmute"
          @click="setContextNotify('all')">
          <div class="flex items-center gap-2">
            <PhBell class="w-4 h-4" />
            <span class="flex flex-col">
              <span>Unmute channel</span>
              <span class="text-[11px] text-theme-text-muted">{{ contextMuteLabel }}</span>
            </span>
          </div>
        </button>
        <button
          v-else
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
          data-testid="context-mute"
          @click="openContextMute">
          <div class="flex items-center gap-2">
            <PhBellSlash class="w-4 h-4" />
            <span>Mute channel…</span>
          </div>
        </button>
        <button
          v-if="textNotifyStore.modeOf(contextTextRoomId) === 'no_mentions'"
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
          data-testid="context-notify-all"
          @click="setContextNotify('all')">
          <div class="flex items-center gap-2">
            <PhBell class="w-4 h-4" />
            <span>Notify me about mentions</span>
          </div>
        </button>
        <button
          v-else-if="!textNotifyStore.isMuted(contextTextRoomId)"
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
          data-testid="context-no-mentions"
          @click="setContextNotify('no_mentions')">
          <div class="flex items-center gap-2">
            <PhBellSimpleSlash class="w-4 h-4" />
            <span>Disable mentions</span>
          </div>
        </button>
        <div v-if="canManageContextRoom" class="border-t border-theme-border my-1"></div>
      </template>

      <!-- Move to Category - With Submenu (manage_rooms) -->
      <div v-if="canManageContextRoom" class="relative group">
        <button
          type="button"
          class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors flex items-center justify-between"
          @mouseenter="onMoveButtonEnter"
          @mouseleave="onMoveButtonLeave">
          <div class="flex items-center gap-2">
            <PhArrowsLeftRight class="w-4 h-4" />

            <span>Move to Category</span>
          </div>

          <PhCaretDown class="w-3 h-3 transform -rotate-90" />
        </button>

        <!-- Invisible bridge to prevent menu from closing when moving cursor -->
        <div
          v-if="showMoveSubmenu"
          class="absolute left-full top-0 w-8 h-full -ml-4 z-[9999]"
          @mouseenter="onBridgeEnter"
          @mouseleave="onBridgeLeave"></div>

        <!-- Move Submenu -->
        <div
          v-if="showMoveSubmenu"
          class="orb-menu absolute left-full top-0 ml-2 bg-theme-bg-secondary border border-theme-border rounded-lg shadow-xl z-[9999] py-1 min-w-[160px]"
          @mouseenter="onSubmenuEnter"
          @mouseleave="onSubmenuLeave">
          <button
            v-for="category in availableCategoriesForMove"
            :key="category.id"
            type="button"
            class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
            @click="onMoveCategorySelect(category.id)">
            {{ category.name }}
          </button>

          <div
            v-if="availableCategoriesForMove.length === 0"
            class="px-4 py-2 text-sm text-theme-text-muted">
            No other categories
          </div>
        </div>
      </div>

      <button
        v-if="canManageContextRoom"
        type="button"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleEditRoom">
        <div class="flex items-center gap-2">
          <PhPencil class="w-4 h-4" />

          <span>Properties</span>
        </div>
      </button>

      <button
        v-if="canEditContextRoomPermissions"
        type="button"
        data-testid="context-room-permissions"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleRoomPermissions">
        <div class="flex items-center gap-2">
          <PhShieldCheck class="w-4 h-4" />

          <span>Permissions</span>
        </div>
      </button>

      <button
        v-if="canManageContextWebhooks"
        type="button"
        data-testid="context-room-webhooks"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-text-secondary hover:bg-theme-bg-hover hover:text-theme-text-primary transition-colors"
        @click="handleRoomWebhooks">
        <div class="flex items-center gap-2">
          <PhWebhooksLogo class="w-4 h-4" />

          <span>Webhooks</span>
        </div>
      </button>

      <div v-if="canManageContextRoom" class="border-t border-theme-border my-1"></div>

      <button
        v-if="canManageContextRoom"
        type="button"
        class="orb-menu-item w-full px-4 py-2 text-left text-sm text-theme-danger hover:bg-theme-bg-hover hover:text-theme-danger transition-colors"
        data-danger
        @click="handleDeleteRoom">
        <div class="flex items-center gap-2">
          <PhTrash class="w-4 h-4" />

          <span>Delete</span>
        </div>
      </button>

      <div
        v-if="!canManageContextRoom && !contextTextRoomId"
        class="px-4 py-2 text-sm text-theme-text-muted">
        No actions available
      </div>
    </div>

    <!-- Click outside to close context menu -->
    <div
      v-if="!isMobileView && (contextMenu.visible || roomContextMenu.visible)"
      class="fixed inset-0 z-40"
      @click="closeAllContextMenus"
      @contextmenu.prevent="closeAllContextMenus"></div>

    <!-- Mobile: category actions (long press or the ⋯ button) -->
    <ActionSheet
      :open="!!isMobileView && contextMenu.visible"
      :title="contextMenu.category?.name"
      testid="category-action-sheet"
      @close="closeContextMenu">
      <template v-if="canManageContextCategory">
        <button
          type="button"
          role="menuitem"
          :class="actionSheetRow"
          @click="handleCreateRoomInCategory">
          <PhPlus class="w-5 h-5" /> Create room
        </button>
        <button type="button" role="menuitem" :class="actionSheetRow" @click="handleRenameCategory">
          <PhPencil class="w-5 h-5" /> Rename
        </button>
      </template>
      <button
        v-if="canEditContextCategoryPermissions"
        type="button"
        role="menuitem"
        :class="actionSheetRow"
        data-testid="sheet-category-permissions"
        @click="handleCategoryPermissions">
        <PhShieldCheck class="w-5 h-5" /> Permissions
      </button>
      <button
        v-if="canManageContextCategory"
        type="button"
        role="menuitem"
        :class="[actionSheetRow, '!text-theme-danger']"
        data-danger
        @click="handleDeleteCategory">
        <PhTrash class="w-5 h-5" /> Delete
      </button>
      <div v-if="!canManageContextCategory" class="px-3 py-3 text-sm text-theme-text-muted">
        No actions available
      </div>
    </ActionSheet>

    <!-- Mobile: room actions (long press) -->
    <ActionSheet
      :open="!!isMobileView && roomContextMenu.visible"
      testid="room-action-sheet"
      @close="closeRoomContextMenu">
      <template v-if="roomContextMenu.room" #title>
        <EmojiText :text="roomContextMenu.room.name" />
      </template>

      <!-- Step 2: choose the target category -->
      <template v-if="sheetMoveStep">
        <button type="button" :class="actionSheetRow" @click="sheetMoveStep = false">
          <PhArrowLeft class="w-5 h-5" /> Move to category
        </button>
        <div class="border-t border-theme-border my-1"></div>
        <button
          v-for="category in availableCategoriesForMove"
          :key="category.id"
          type="button"
          role="menuitem"
          :class="actionSheetRow"
          @click="handleMoveRoom(category.id)">
          {{ category.name }}
        </button>
        <div
          v-if="availableCategoriesForMove.length === 0"
          class="px-3 py-3 text-sm text-theme-text-muted">
          No other categories
        </div>
      </template>

      <template v-else>
        <template v-if="contextTextRoomId">
          <button
            v-if="textChatStore.isUnread(contextTextRoomId)"
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="markContextRoomRead">
            <PhChecks class="w-5 h-5" /> Mark as read
          </button>
          <button
            v-if="textNotifyStore.isMuted(contextTextRoomId)"
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="setContextNotify('all')">
            <PhBell class="w-5 h-5" />
            <span class="flex flex-col">
              <span>Unmute channel</span>
              <span class="text-xs text-theme-text-muted">{{ contextMuteLabel }}</span>
            </span>
          </button>
          <button
            v-else
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="openContextMute">
            <PhBellSlash class="w-5 h-5" /> Mute channel…
          </button>
          <button
            v-if="textNotifyStore.modeOf(contextTextRoomId) === 'no_mentions'"
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="setContextNotify('all')">
            <PhBell class="w-5 h-5" /> Notify me about mentions
          </button>
          <button
            v-else-if="!textNotifyStore.isMuted(contextTextRoomId)"
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="setContextNotify('no_mentions')">
            <PhBellSimpleSlash class="w-5 h-5" /> Disable mentions
          </button>
        </template>

        <template v-if="canManageContextRoom">
          <button
            type="button"
            role="menuitem"
            :class="actionSheetRow"
            @click="sheetMoveStep = true">
            <PhArrowsLeftRight class="w-5 h-5" /> Move to category
          </button>
          <button type="button" role="menuitem" :class="actionSheetRow" @click="handleEditRoom">
            <PhPencil class="w-5 h-5" /> Properties
          </button>
        </template>
        <button
          v-if="canEditContextRoomPermissions"
          type="button"
          role="menuitem"
          :class="actionSheetRow"
          data-testid="sheet-room-permissions"
          @click="handleRoomPermissions">
          <PhShieldCheck class="w-5 h-5" /> Permissions
        </button>
        <button
          v-if="canManageContextWebhooks"
          type="button"
          role="menuitem"
          :class="actionSheetRow"
          data-testid="sheet-room-webhooks"
          @click="handleRoomWebhooks">
          <PhWebhooksLogo class="w-5 h-5" /> Webhooks
        </button>
        <button
          v-if="canManageContextRoom"
          type="button"
          role="menuitem"
          :class="[actionSheetRow, '!text-theme-danger']"
          data-danger
          @click="handleDeleteRoom">
          <PhTrash class="w-5 h-5" /> Delete
        </button>
        <div
          v-if="!canManageContextRoom && !contextTextRoomId"
          class="px-3 py-3 text-sm text-theme-text-muted">
          No actions available
        </div>
      </template>
    </ActionSheet>

    <PermissionsModal
      v-if="permissionsTarget"
      :target-type="permissionsTarget.type"
      :target-id="permissionsTarget.id"
      :target-name="permissionsTarget.name"
      :category-id="permissionsTarget.categoryId"
      @close="permissionsTarget = null" />

    <WebhooksModal
      v-if="webhooksTarget"
      :room-id="webhooksTarget.id"
      :room-name="webhooksTarget.name"
      @close="webhooksTarget = null" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from "vue"
import { storeToRefs } from "pinia"
import RoomCard from "@/components/RoomCard.vue"
import PermissionsModal from "@/components/PermissionsModal.vue"
import WebhooksModal from "@/components/WebhooksModal.vue"
import ActionSheet, { actionSheetRow } from "@/components/common/ActionSheet.vue"
import EmojiText from "@/components/common/EmojiText.vue"
import DirectMessageList from "@/components/DirectMessageList.vue"
import { createLongPress } from "@/composables/useLongPress"
import { useEscapeToClose } from "@/composables/useEscapeToClose"
import {
  PhCaretDown,
  PhPlanet,
  PhPlus,
  PhDotsThree,
  PhPencil,
  PhTrash,
  PhShieldCheck,
  PhWebhooksLogo,
  PhArrowsLeftRight,
  PhBell,
  PhBellSimpleSlash,
  PhBellSlash,
  PhChecks,
  PhArrowLeft,
} from "@phosphor-icons/vue"
import {
  useRoomStore,
  useCategoryStore,
  usePermissionsStore,
  useTextChatStore,
  useWrappedStore,
  useTextNotifyStore,
  useUsersStore,
  useDirectMessagesStore,
  useConfigStore,
} from "@/stores"
import { describeMute } from "@/stores/textNotify"
import type { TextNotifyMode } from "@/types/textChat"
import { Permission } from "@/types/permissions"
import { useUserContextMenu } from "@/composables/useUserContextMenu"
import { useConnectionStatusLabel } from "@/composables/useConnectionStatusLabel"
import { apiService } from "@/services/api"
import type { Room, Category } from "@/types"

interface CategorizedRoom {
  id: string
  name: string
  rooms: Room[]
}

interface Props {
  activeRoomId: string | null
  isMobileView?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  "room-selected": [roomId: string]
  "create-room": []
  "create-room-in-category": [payload: { categoryId: string; categoryName: string }]
  "rename-category": [payload: { categoryId: string; categoryName: string }]
  "delete-category": [payload: { categoryId: string; categoryName: string }]
  "move-room": [payload: { roomId: string; targetCategoryId: string }]
  "edit-room": [
    payload: { roomId: string; roomName: string; maxUsers: number; type: string; world: string },
  ]
  "delete-room": [payload: { roomId: string; roomName: string; userCount: number }]
  "close-mobile-sidebar": []
  "room-order-updated": [payload: { orders: Record<string, number> }]
}>()
// Use stores directly for reactivity
const roomStore = useRoomStore()
const categoryStore = useCategoryStore()
const permissionsStore = usePermissionsStore()
const textChatStore = useTextChatStore()
const wrappedStore = useWrappedStore()
const dmStore = useDirectMessagesStore()
const configStore = useConfigStore()

// Direct messages need text chat on the server; users who can't start one
// still see the switch while they have some (e.g. a role was taken away).
const showHomeSwitch = computed(
  () =>
    configStore.textChannelsEnabled &&
    (permissionsStore.can(Permission.SendDirectMessages) || dmStore.list.length > 0),
)
const dmUnread = computed(() => dmStore.list.some((dm) => textChatStore.isUnread(dm.roomId)))
const textNotifyStore = useTextNotifyStore()
const usersStore = useUsersStore()
const {
  visible: connectionVisible,
  shownStatus: connectionShown,
  label: connectionLabel,
} = useConnectionStatusLabel()
const { rooms } = storeToRefs(roomStore)
const { categories } = storeToRefs(categoryStore)
const { isUserContextMenuOpen } = useUserContextMenu()

// UI gating mirrors backend RBAC; the backend re-checks every action.
const canCreateRooms = computed(() => permissionsStore.canManageAnyRooms)
// Shares one footer (and its divider) with the Create Room button.
const showWrapped = computed(() => !props.isMobileView && wrappedStore.available)
// Reordering is a server-wide action (PUT /rooms/order, /categories/reorder).
// Off on mobile: HTML5 drag would take over the long press.
const isDraggable = computed(
  () =>
    !props.isMobileView &&
    permissionsStore.can(Permission.ManageRooms) &&
    !isUserContextMenuOpen.value,
)

// "3 online · 2 in voice": tells at a glance whether anyone is around.
const presenceSummary = computed(() => {
  const online = usersStore.allUsers.filter((u) => u.is_online).length
  const inVoice = (rooms.value ?? [])
    .filter((r) => r.type !== "text")
    .reduce((sum, r) => sum + (r.user_count || 0), 0)
  return inVoice > 0 ? `${online} online · ${inVoice} in voice` : `${online} online`
})

const isHidden = computed(() => {
  return !rooms.value || rooms.value.length === 0
})

const expandedCategories = ref(new Set<string>())

// Visible (the backend only sends rooms we can view) but not joinable.
// Text channels need no Connect: anyone who sees them can read.
const isRoomLocked = (room: Room) =>
  room.type !== "text" &&
  permissionsStore.loaded &&
  !permissionsStore.can(Permission.Connect, { roomId: room.id })

// The open text channel is highlighted instead of the call while it is shown.
const isRoomActive = (room: Room) =>
  textChatStore.activeChannelId
    ? room.id === textChatStore.activeChannelId
    : room.id === props.activeRoomId

// Highlight both the shown text channel and the voice room we are connected to.
// Clicks still go through isRoomActive, so tapping the call room while a text
// channel is open switches back to the call.
const isRoomHighlighted = (room: Room) => isRoomActive(room) || room.id === props.activeRoomId

const handleRoomClick = (room: Room) => {
  if (!isRoomActive(room)) {
    emit("room-selected", room.id)
  }
}

const categorizedRooms = computed(() => {
  const result: CategorizedRoom[] = []
  const categoryRoomMap = new Map<string, { id: string; name: string; rooms: Room[] }>()

  // Group rooms by category ID
  rooms.value?.forEach((room) => {
    const categoryId = room.category
    // Look up category name from the categories list
    const category = categories.value?.find((c) => c.id === categoryId)
    const categoryName = category?.name || room.category_name || categoryId

    if (!categoryRoomMap.has(categoryId)) {
      categoryRoomMap.set(categoryId, {
        id: categoryId,
        name: categoryName,
        rooms: [],
      })
    }
    categoryRoomMap.get(categoryId)!.rooms.push(room)
  })

  // Convert to array format, sort rooms by sort_order, and expand all categories by default
  categoryRoomMap.forEach((categoryData) => {
    // Sort rooms by sort_order
    categoryData.rooms.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
    result.push(categoryData)
    expandedCategories.value.add(categoryData.name)
  })

  // Also add empty categories from the categories list (only for users who
  // can manage them; others shouldn't see categories with no visible rooms)
  categories.value?.forEach((category) => {
    const exists = result.some((c) => c.id === category.id)
    if (!exists && permissionsStore.can(Permission.ManageRooms, { categoryId: category.id })) {
      result.push({ id: category.id, name: category.name, rooms: [] })
      expandedCategories.value.add(category.name)
    }
  })

  // Sort categories by sort_order
  result.sort((a, b) => {
    const catA = categories.value?.find((c) => c.id === a.id)
    const catB = categories.value?.find((c) => c.id === b.id)
    return (catA?.sort_order || 0) - (catB?.sort_order || 0)
  })

  return result
})

const toggleCategory = (categoryName: string) => {
  if (expandedCategories.value.has(categoryName)) {
    expandedCategories.value.delete(categoryName)
  } else {
    expandedCategories.value.add(categoryName)
  }
}

// Context Menu State
const contextMenu = ref({
  visible: false,
  x: 0,
  y: 0,
  category: null as CategorizedRoom | null,
})

const canManageContextCategory = computed(() =>
  permissionsStore.can(Permission.ManageRooms, { categoryId: contextMenu.value.category?.id }),
)

const showContextMenu = (event: MouseEvent, category: CategorizedRoom) => {
  contextMenu.value = {
    visible: true,
    x: event.clientX,
    y: event.clientY,
    category,
  }
}

const closeContextMenu = () => {
  contextMenu.value.visible = false
  contextMenu.value.category = null
}

// Mobile: a long press on a category header opens its action sheet.
let pressedCategory: CategorizedRoom | null = null
const categoryLongPress = createLongPress(
  () => {
    if (!pressedCategory) return
    closeRoomContextMenu()
    contextMenu.value = { visible: true, x: 0, y: 0, category: pressedCategory }
  },
  { enabled: () => !!props.isMobileView },
)
onBeforeUnmount(categoryLongPress.cancel)

const onCategoryPointerdown = (event: PointerEvent, category: CategorizedRoom) => {
  pressedCategory = category
  categoryLongPress.onPointerdown(event)
}

const handleCreateRoomInCategory = () => {
  if (contextMenu.value.category) {
    // Use the category ID and name directly from the context menu
    // categorizedRooms now properly stores the category ID from room.category
    emit("create-room-in-category", {
      categoryId: contextMenu.value.category.id,
      categoryName: contextMenu.value.category.name,
    })
  }
  closeContextMenu()
}

const handleRenameCategory = () => {
  if (contextMenu.value.category) {
    // Use the category ID and name directly from the context menu
    emit("rename-category", {
      categoryId: contextMenu.value.category.id,
      categoryName: contextMenu.value.category.name,
    })
  }
  closeContextMenu()
}

const handleDeleteCategory = () => {
  if (contextMenu.value.category) {
    // Use the category ID and name directly from the context menu
    emit("delete-category", {
      categoryId: contextMenu.value.category.id,
      categoryName: contextMenu.value.category.name,
    })
  }
  closeContextMenu()
}

// Room Context Menu State
const roomContextMenu = ref({
  visible: false,
  x: 0,
  y: 0,
  room: null as Room | null,
})

const showMoveSubmenu = ref(false)
// Mobile sheet: second step that lists the target categories.
const sheetMoveStep = ref(false)
const isHoveringSubmenu = ref(false)
let submenuHideTimeout: ReturnType<typeof setTimeout> | null = null

// Get available categories for moving (exclude current room's category)
const availableCategoriesForMove = computed(() => {
  const movable = (categories.value || []).filter((cat) =>
    permissionsStore.can(Permission.ManageRooms, { categoryId: cat.id }),
  )
  if (!roomContextMenu.value.room) return movable
  return movable.filter((cat) => cat.id !== roomContextMenu.value.room?.category)
})

const canManageContextRoom = computed(() =>
  permissionsStore.can(Permission.ManageRooms, { roomId: roomContextMenu.value.room?.id }),
)

const contextTextRoomId = computed(() =>
  roomContextMenu.value.room?.type === "text" ? roomContextMenu.value.room.id : null,
)
const contextMuteLabel = computed(() =>
  contextTextRoomId.value ? describeMute(textNotifyStore.settingOf(contextTextRoomId.value)) : "",
)

function markContextRoomRead() {
  if (contextTextRoomId.value) textChatStore.markChannelRead(contextTextRoomId.value)
  closeRoomContextMenu()
}

function setContextNotify(mode: TextNotifyMode) {
  const roomId = contextTextRoomId.value
  closeRoomContextMenu()
  if (roomId) {
    textNotifyStore.setMode(roomId, mode).catch(() => {
      textChatStore.lastError = "Failed to change notification settings."
    })
  }
}

function openContextMute() {
  const roomId = contextTextRoomId.value
  closeRoomContextMenu()
  // Mounted at the app root (the context menu is a popover).
  if (roomId) textNotifyStore.openMuteModal(roomId)
}

const showRoomContextMenu = (event: MouseEvent, room: Room) => {
  // Close category menu if open
  closeContextMenu()

  roomContextMenu.value = {
    visible: true,
    x: event.clientX,
    y: event.clientY,
    room,
  }
}

// Mobile: the long press opens the room menu as a bottom sheet.
const openRoomSheet = (room: Room) => {
  closeContextMenu()
  sheetMoveStep.value = false
  roomContextMenu.value = { visible: true, x: 0, y: 0, room }
}

const closeRoomContextMenu = () => {
  roomContextMenu.value.visible = false
  roomContextMenu.value.room = null
  sheetMoveStep.value = false
  showMoveSubmenu.value = false
  isHoveringSubmenu.value = false
  // Clear any pending hide timeout
  if (submenuHideTimeout) {
    clearTimeout(submenuHideTimeout)
    submenuHideTimeout = null
  }
}

const closeAllContextMenus = () => {
  closeContextMenu()
  closeRoomContextMenu()
}

// The desktop menus; the mobile action sheets handle Escape themselves.
useEscapeToClose(
  () => !props.isMobileView && (contextMenu.value.visible || roomContextMenu.value.visible),
  closeAllContextMenus,
)

// Smart submenu hover handlers with delay
const SUBMENU_HIDE_DELAY = 400 // Longer delay for better UX

const onMoveButtonEnter = () => {
  // Clear any pending hide timeout
  if (submenuHideTimeout) {
    clearTimeout(submenuHideTimeout)
    submenuHideTimeout = null
  }
  showMoveSubmenu.value = true
}

const onMoveButtonLeave = () => {
  // Delay hiding to allow user to move cursor to submenu or bridge
  submenuHideTimeout = setTimeout(() => {
    if (!isHoveringSubmenu.value) {
      showMoveSubmenu.value = false
    }
  }, SUBMENU_HIDE_DELAY)
}

const onBridgeEnter = () => {
  isHoveringSubmenu.value = true
  // Clear any pending hide timeout
  if (submenuHideTimeout) {
    clearTimeout(submenuHideTimeout)
    submenuHideTimeout = null
  }
}

const onBridgeLeave = () => {
  // Small delay to allow moving from bridge to submenu
  submenuHideTimeout = setTimeout(() => {
    isHoveringSubmenu.value = false
    showMoveSubmenu.value = false
  }, 100)
}

const onSubmenuEnter = () => {
  isHoveringSubmenu.value = true
  // Clear any pending hide timeout
  if (submenuHideTimeout) {
    clearTimeout(submenuHideTimeout)
    submenuHideTimeout = null
  }
}

const onSubmenuLeave = () => {
  // Delay hiding to check if user is moving back to bridge or button
  submenuHideTimeout = setTimeout(() => {
    isHoveringSubmenu.value = false
    showMoveSubmenu.value = false
  }, SUBMENU_HIDE_DELAY)
}

const onMoveCategorySelect = (targetCategoryId: string) => {
  // Clear timeout and hide immediately when selecting
  if (submenuHideTimeout) {
    clearTimeout(submenuHideTimeout)
    submenuHideTimeout = null
  }
  isHoveringSubmenu.value = false
  showMoveSubmenu.value = false
  handleMoveRoom(targetCategoryId)
}

const handleMoveRoom = (targetCategoryId: string) => {
  if (roomContextMenu.value.room) {
    emit("move-room", {
      roomId: roomContextMenu.value.room.id,
      targetCategoryId,
    })
  }
  closeRoomContextMenu()
}

// Editing overrides needs manage_roles plus manage_rooms in the target.
const canEditContextRoomPermissions = computed(
  () => permissionsStore.canManageRoles && canManageContextRoom.value,
)
const canEditContextCategoryPermissions = computed(
  () => permissionsStore.canManageRoles && canManageContextCategory.value,
)

const permissionsTarget = ref<{
  type: "room" | "category"
  id: string
  name: string
  categoryId?: string
} | null>(null)

const canManageContextWebhooks = computed(
  () =>
    !!contextTextRoomId.value &&
    permissionsStore.can(Permission.ManageWebhooks, { roomId: contextTextRoomId.value }),
)
const webhooksTarget = ref<{ id: string; name: string } | null>(null)
const handleRoomWebhooks = () => {
  const room = roomContextMenu.value.room
  if (room) webhooksTarget.value = { id: room.id, name: room.name }
  closeRoomContextMenu()
}

const handleRoomPermissions = () => {
  const room = roomContextMenu.value.room
  if (room) {
    permissionsTarget.value = {
      type: "room",
      id: room.id,
      name: room.name,
      categoryId: room.category,
    }
  }
  closeRoomContextMenu()
}

const handleCategoryPermissions = () => {
  const category = contextMenu.value.category
  if (category) {
    permissionsTarget.value = { type: "category", id: category.id, name: category.name }
  }
  closeContextMenu()
}

const handleEditRoom = () => {
  if (roomContextMenu.value.room) {
    emit("edit-room", {
      roomId: roomContextMenu.value.room.id,
      roomName: roomContextMenu.value.room.name,
      maxUsers: roomContextMenu.value.room.max_users,
      type: roomContextMenu.value.room.type,
      world: roomContextMenu.value.room.world,
    })
  }
  closeRoomContextMenu()
}

const handleDeleteRoom = () => {
  if (roomContextMenu.value.room) {
    emit("delete-room", {
      roomId: roomContextMenu.value.room.id,
      roomName: roomContextMenu.value.room.name,
      userCount: roomContextMenu.value.room.user_count,
    })
  }
  closeRoomContextMenu()
}

// Drag and Drop State
const draggedRoom = ref<Room | null>(null)
const dragOverCategory = ref<string | null>(null)
const dragSourceCategory = ref<string | null>(null)
const activeDropZone = ref<{
  categoryId: string
  position: number | "before-first" | "after-last"
} | null>(null)

// Category Drag and Drop State
const draggedCategory = ref<CategorizedRoom | Category | null>(null)
const activeCategoryDropZone = ref<{
  position: number | "before-first" | "after-last"
} | null>(null)

// Drag Start - when user starts dragging a room
const handleDragStart = (event: DragEvent, room: Room, categoryId: string) => {
  draggedRoom.value = room
  dragSourceCategory.value = categoryId

  // Set drag data
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", room.id)

    // Set a custom drag image if needed
    const target = event.target as HTMLElement
    if (target) {
      event.dataTransfer.setDragImage(target, 0, 0)
    }
  }

  // Close any open context menus
  closeAllContextMenus()
}

// Drag End - cleanup after drag ends
const handleDragEnd = () => {
  draggedRoom.value = null
  dragOverCategory.value = null
  dragSourceCategory.value = null
  activeDropZone.value = null
}

// Handle drag over drop zones
const handleDropZoneDragOver = (
  event: DragEvent,
  categoryId: string,
  position: number | "before-first" | "after-last",
) => {
  event.preventDefault()

  if (!draggedRoom.value) return

  // Show drop zones for all categories
  activeDropZone.value = { categoryId, position }
  event.dataTransfer!.dropEffect = "move"
}

// Handle drop on drop zones
const handleDropZoneDrop = async (event: DragEvent, categoryId: string, targetIndex: number) => {
  event.preventDefault()
  event.stopPropagation()

  if (!draggedRoom.value) {
    handleDragEnd()
    return
  }

  const sourceRoom = draggedRoom.value
  const isSameCategory = sourceRoom.category === categoryId

  try {
    if (isSameCategory) {
      // Reordering within the same category
      await reorderRoomsInCategory(categoryId, sourceRoom, targetIndex)
    } else {
      // Moving to a different category at a specific position
      await moveRoomToCategoryAtPosition(sourceRoom, categoryId, targetIndex)
    }
  } catch (error) {
    console.error("Failed to update room order:", error)
  }

  handleDragEnd()
}

// Handle drag over category drop zone
const handleCategoryDragOver = (event: DragEvent, categoryId: string) => {
  event.preventDefault()
  dragOverCategory.value = categoryId
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "move"
  }
}

// Handle drop on category drop zone
const handleCategoryDrop = async (event: DragEvent, categoryId: string) => {
  event.preventDefault()
  event.stopPropagation()

  if (!draggedRoom.value || draggedRoom.value.category === categoryId) {
    handleDragEnd()
    return
  }

  try {
    await moveRoomToCategory(draggedRoom.value, categoryId)
  } catch (error) {
    console.error("Failed to move room to category:", error)
  }

  handleDragEnd()
}

// Reorder rooms within the same category
const reorderRoomsInCategory = async (
  categoryId: string,
  sourceRoom: Room,
  targetIndex: number,
) => {
  // Get all rooms in this category
  const categoryRooms = rooms.value
    .filter((r) => r.category === categoryId)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))

  const sourceIndex = categoryRooms.findIndex((r) => r.id === sourceRoom.id)
  if (sourceIndex === -1) return

  // If dropping at the same position, do nothing
  if (sourceIndex === targetIndex || sourceIndex === targetIndex - 1) {
    return
  }

  // Reorder the array
  const [movedRoom] = categoryRooms.splice(sourceIndex, 1)

  // Adjust target index if moving down
  let adjustedTargetIndex = targetIndex
  if (sourceIndex < targetIndex) {
    adjustedTargetIndex = targetIndex - 1
  }

  categoryRooms.splice(adjustedTargetIndex, 0, movedRoom)

  // Assign new sort orders
  const updates: Record<string, number> = {}
  categoryRooms.forEach((room, index) => {
    updates[room.id] = index + 1
  })

  // Update local state immediately for responsiveness
  roomStore.reorderRooms(updates)

  // Update backend
  await apiService.updateRoomOrder(updates)
}

// Move room to a different category
const moveRoomToCategory = async (room: Room, targetCategoryId: string) => {
  // Find the highest sort_order in the target category
  const targetCategoryRooms = rooms.value.filter((r) => r.category === targetCategoryId)
  const maxSortOrder = targetCategoryRooms.reduce((max, r) => Math.max(max, r.sort_order || 0), 0)

  // Update room category via existing API
  await apiService.updateRoom(room.id, { category: targetCategoryId })

  // Update sort order in new category
  const updates: Record<string, number> = {
    [room.id]: maxSortOrder + 1,
  }

  // Update local state
  roomStore.moveRoomToCategory(room.id, targetCategoryId)
  roomStore.reorderRooms(updates)

  // Update backend sort order
  await apiService.updateRoomOrder(updates)

  // Emit event for parent component
  emit("move-room", { roomId: room.id, targetCategoryId })
}

// Move room to a different category at a specific position
const moveRoomToCategoryAtPosition = async (
  room: Room,
  targetCategoryId: string,
  targetIndex: number,
) => {
  // Get all rooms in the target category
  const targetCategoryRooms = rooms.value
    .filter((r) => r.category === targetCategoryId)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))

  // Update room category via existing API
  await apiService.updateRoom(room.id, { category: targetCategoryId })

  // Insert the room at the target position
  const roomCopy = { ...room, category: targetCategoryId }
  targetCategoryRooms.splice(targetIndex, 0, roomCopy)

  // Reassign sort orders for all rooms in the target category
  const updates: Record<string, number> = {}
  targetCategoryRooms.forEach((r, index) => {
    updates[r.id] = index + 1
  })

  // Update local state
  roomStore.moveRoomToCategory(room.id, targetCategoryId)
  roomStore.reorderRooms(updates)

  // Update backend sort order
  await apiService.updateRoomOrder(updates)

  // Emit event for parent component
  emit("move-room", { roomId: room.id, targetCategoryId })
}

// Category Drag and Drop Functions
// Category Drag Start - when user starts dragging a category header
const handleCategoryDragStart = (event: DragEvent, category: CategorizedRoom | Category) => {
  draggedCategory.value = category

  // Set drag data
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", category.id)

    // Set a custom drag image
    const target = event.target as HTMLElement
    if (target) {
      event.dataTransfer.setDragImage(target, 0, 0)
    }
  }

  // Close any open context menus
  closeAllContextMenus()
}

// Category Drag End - cleanup after drag ends
const handleCategoryDragEnd = () => {
  draggedCategory.value = null
  activeCategoryDropZone.value = null
}

// Handle drag over category drop zones
const handleCategoryDropZoneDragOver = (
  event: DragEvent,
  position: number | "before-first" | "after-last",
) => {
  event.preventDefault()

  if (!draggedCategory.value) return

  activeCategoryDropZone.value = { position }
  event.dataTransfer!.dropEffect = "move"
}

// Handle drop on category drop zones
const handleCategoryDropZoneDrop = async (event: DragEvent, targetIndex: number) => {
  event.preventDefault()
  event.stopPropagation()

  if (!draggedCategory.value) {
    handleCategoryDragEnd()
    return
  }

  const sourceCategory = draggedCategory.value

  try {
    await reorderCategories(sourceCategory, targetIndex)
  } catch (error) {
    console.error("Failed to update category order:", error)
  } finally {
    // Always clear drag state after reordering completes
    handleCategoryDragEnd()
  }
}

// Reorder categories
const reorderCategories = async (
  sourceCategory: CategorizedRoom | Category,
  targetIndex: number,
) => {
  // Get all categories sorted by sort_order
  const sortedCategories = [...categories.value].sort(
    (a, b) => (a.sort_order || 0) - (b.sort_order || 0),
  )

  const sourceIndex = sortedCategories.findIndex((c) => c.id === sourceCategory.id)
  if (sourceIndex === -1) {
    console.error("Source category not found:", sourceCategory.id)
    return
  }

  // If dropping at the same position, do nothing
  if (sourceIndex === targetIndex || sourceIndex === targetIndex - 1) {
    console.log("Dropping at same position, skipping")
    return
  }

  // Reorder the array
  const [movedCategory] = sortedCategories.splice(sourceIndex, 1)
  console.log("Moved category:", movedCategory.name)

  // Adjust target index if moving down
  let adjustedTargetIndex = targetIndex
  if (sourceIndex < targetIndex) {
    adjustedTargetIndex = targetIndex - 1
  }

  sortedCategories.splice(adjustedTargetIndex, 0, movedCategory)

  // Assign new sort orders
  const updates: Record<string, number> = {}
  sortedCategories.forEach((category, index) => {
    updates[category.id] = index + 1
  })

  // Create a new sorted categories array for immediate UI update
  const newCategoriesOrder = sortedCategories.map((cat, index) => ({
    ...cat,
    sort_order: index + 1,
  }))

  // Update local state immediately for responsiveness
  categoryStore.setCategories(newCategoriesOrder)

  // Update backend
  await apiService.updateCategoryOrder(updates)
}
</script>

<style scoped>
/* Long press opens the category action sheet instead of selecting text. */
.touch-category {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* Server / direct messages tabs in the header: the active one is
   underlined with the accent. */
.home-tab {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0 0.5rem;
  font-size: 0.875rem;
  font-weight: 600;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  transition:
    color 150ms,
    border-color 150ms;
}
.home-tab-active {
  color: var(--orb-text-primary);
  border-bottom-color: var(--orb-accent);
}
.home-tab-idle {
  color: var(--orb-text-muted);
}
.home-tab-idle:hover {
  color: var(--orb-text-primary);
}
</style>
