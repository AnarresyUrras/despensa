import { linkedShoppingForRecipeEdit } from './features/shopping/linkedRecipeShopping.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { effectiveLocationId } from './domain/legacyLocationSelection.js';
import { observePantryTransfer } from './domain/pantryStockTransfer.js';
import { withKitchenLocationNames, withKitchenStockLocationNames } from './domain/kitchenLocationPresentation.js';
import { isFreezerIngredient } from './domain/freezerItemType.js';
import { supabase } from './services/supabaseClient.js';
import { membershipSettingsClient } from './services/membershipSettingsClient.js';
import { useAuthSession } from './features/auth/useAuthSession.js';
import { useLogout } from './features/auth/useLogout.js';
import { canCreateNormalizedHouseholds, useHousehold } from './features/household/useHousehold.js';
import { AppHeader, AppNavigation, AppNotices, AppFooter } from './components/layout/AppShell.jsx';
import { AppStyles } from './components/layout/AppStyles.jsx';
import { AppLocale, useLocalePreference } from './i18n/appLocale.js';
import { SearchBox, InventoryViewSwitch } from './components/ui/ViewControls.jsx';
import { AuthView } from './features/auth/AuthView.jsx';
import { PasswordRecoveryView } from './features/auth/PasswordRecoveryView.jsx';
import { AccountEmailSettings } from './features/auth/AccountEmailSettings.jsx';
import { AccountProfileExport } from './features/auth/AccountProfileExport.jsx';
import { accountProfileExportEnabled } from './features/auth/accountProfileExport.js';
import { HouseholdSetup } from './features/household/HouseholdSetup.jsx';
import { HouseholdSettings } from './features/household/HouseholdSettings.jsx';
import { useOnboarding, isFirstLocalVisit } from './features/onboarding/useOnboarding.js';
import { OnboardingGuide, OnboardingContext, OnboardingSettings } from './features/onboarding/OnboardingGuide.jsx';
import {
  KINDS,
  KEY_BY_KIND,
  defaultCategories,
  normalize,
  emptyData,
  demoData,
  toRows,
  fromRows
} from './domain/householdData.js';
import { usePersistence } from './features/sync/usePersistence.js';
import { createWriteCoordinator } from './features/sync/writeCoordinator.js';
import { createFileStorage } from './features/sync/fileStorage.js';
import { useSignedFileUrls } from './features/sync/useSignedFileUrls.js';
import { readStorageSnapshot } from './domain/storageSnapshot.js';
import { inventoryEditPayload } from './services/inventoryWorkflows.js';
import { useCloudSync } from './features/sync/useCloudSync.js';
import { createDurableWriteCoordinator, readPendingOutbox } from './features/sync/durableWriteCoordinator.js';
import { OutboxReview } from './features/sync/OutboxReview.jsx';
import { useOutboxStartup } from './features/sync/useOutboxStartup.js';

import { useNavigationUi } from './components/layout/useNavigationUi.js';
import { useInventoryUi } from './features/inventory/useInventoryUi.js';
import { useFreezerUi } from './features/freezer/useFreezerUi.js';
import { useCatalogUi } from './features/catalog/useCatalogUi.js';
import { useShoppingUi } from './features/shopping/useShoppingUi.js';
import { useShoppingClock } from './features/shopping/useShoppingClock.js';
import { useSpendingUi } from './features/spending/useSpendingUi.js';
import { usePlanningUi } from './features/meal-planning/usePlanningUi.js';
import { useEditing } from './hooks/useEditing.js';
import { verdictFor, lastPrice, shopsOf, offerStock } from './features/catalog/priceRules.js';
import { createCatalogActions } from './features/catalog/catalogActions.js';
import { createShoppingActions } from './features/shopping/shoppingActions.js';
import { createPurchaseActions } from './features/spending/purchaseActions.js';
import { useHouseholdSelectors } from './features/household/useHouseholdSelectors.js';
import { recordMovement } from './features/activity/movementRules.js';
import { createPlanActions } from './features/meal-planning/planActions.js';
import { createPlanProcessor } from './features/meal-planning/planProcessor.js';
import { createDurablePlanProcessor, readPlanAutomaticFrom } from './features/meal-planning/durablePlanProcessor.js';
import { createCookingActions } from './features/meal-planning/cookingActions.js';
import { createFreezerActions } from './features/freezer/freezerActions.js';
import { createRecipeCostContext } from './features/recipes/recipeCost.js';
import { RecipesView } from './features/recipes/RecipesView.jsx';
import { createRecipeActions } from './features/recipes/recipeActions.js';
import { isStructuredRecipeEditingEnabled } from './features/recipes/recipeDetails.js';
import { planRecipeStockAssignment } from './features/recipes/recipeStockAssignment.js';
import { planRecipeCostExclusion } from './features/recipes/recipeCostExclusions.js';
import { usePlanScheduler } from './features/meal-planning/usePlanScheduler.js';

import { ShoppingView } from './features/shopping/ShoppingView.jsx';
import { unlistedRecipeShortages } from './features/shopping/recipeShortageShopping.js';
import { useActivePromotions } from './features/catalog/useActivePromotions.js';
import { promotionRows } from './features/catalog/activePromotions.js';
import { consumptionCalendarDate } from './domain/inventory/consumptionRules.js';
import { OffersView } from './features/catalog/OffersView.jsx';
import { FullProductEditor } from './features/catalog/FullProductEditor.jsx';
import { InventoryView } from './features/inventory/InventoryView.jsx';
import { applyLocalKitchenAutoLocations, kitchenAutoLocationRequest } from './features/inventory/kitchenAutoLocations.js';
import { replaceKitchenLayout } from './features/inventory/kitchenLayoutPersistence.js';
import { FreezerView } from './features/freezer/FreezerView.jsx';
import { CookingCompletionDialog } from './features/cooking-mode/CookingCompletionDialog.jsx';
import { OnboardingRecipeDemo, createExampleRecipe } from './features/onboarding/OnboardingRecipeDemo.jsx';
import { cookingDraftScope, startCookingDraft, restoreCookingDraft, clearCookingDraft } from './features/cooking-mode/cookingDraftStore.js';
import { CookingModeView } from './features/cooking-mode/CookingModeView.jsx';
import { CookingFreezerDialog } from './features/freezer/CookingFreezerDialog.jsx';
import { cookingYieldKey, hasCookingYield } from './features/recipes/cookingYield.js';
import { DashboardView } from './features/dashboard/DashboardView.jsx';
import { NotificationCenter } from './features/notifications/NotificationCenter.jsx';
import { useNotificationCenter } from './features/notifications/useNotificationCenter.js';
import { SpendingView } from './features/spending/SpendingView.jsx';
import { useNormalizedExpenseVoids } from './features/spending/useNormalizedExpenseVoids.js';
import { useNormalizedOffers } from './features/catalog/useNormalizedOffers.js';
import { projectNormalizedOffers } from './features/catalog/normalizedOffers.js';
import { productPriceTimeline } from './domain/productPriceTimeline.js';
import { selectResolvedStock, selectNormalizedLocationOptions } from './domain/normalizedHousehold.js';
import { CookPicker } from './features/meal-planning/CookPicker.jsx';
import { PlanPicker } from './features/meal-planning/PlanPicker.jsx';
import { BarcodeScanner } from './features/inventory/BarcodeScanner.jsx';
import { clearReceiptDraft, readReceiptDraft, receiptDraftScope } from './services/receipts/receiptDraftStore.js';
import { ReceiptScanSession } from './features/receipts/ReceiptScanSession.jsx';
import { createBarcodeActions } from './features/inventory/barcodeActions.js';
import { pantryBarcodeLocations } from './features/inventory/normalizedBarcodeStock.js';
import { createInventoryActions } from './features/inventory/inventoryActions.js';
import { resolveStock } from './features/inventory/stockRules.js';
import {
  syncAutoShopping,
  isShoppingDismissal,
  selectShoppingItems,
  isShoppingCompleted,
  projectShoppingState,
  matchesShoppingPurchase,
  hasExpiredShoppingDismissal,
  hasRestockShoppingItem
} from './features/shopping/shoppingRequirements.js';

const OUTBOX_ENABLED = import.meta.env.VITE_OUTBOX_ENABLED === 'true';
const CLIENT_ID = crypto.randomUUID(); // um eigene Realtime-Echos zu ignorieren

/* ---------- Hilfsfunktionen ---------- */

/* ---------- App ---------- */

function App({ localeCatalogs } = {}) {

  const [message, setMessage] = useState('');
  const [firstLocalVisit] = useState(() => isFirstLocalVisit(Boolean(supabase)));
  const [guideFocus, setGuideFocus] = useState(null);
  const [demoCookingScope, setDemoCookingScope] = useState(null);

  useEffect(() => {
    if (!guideFocus) return;
    const target = document.querySelector(guideFocus.selector) ?? document.querySelector('main h1');
    if (!target) return;
    if (!target.matches('input, button, select, textarea, a[href], [tabindex]')) target.tabIndex = -1;
    target.focus();
  }, [guideFocus]);
  const [selectedRecipeId, setSelectedRecipeId] = useState(null);
  const [notificationTarget, setNotificationTarget] = useState(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const receiptTriggerRef = useRef(null);
  const receiptResumeCheckedRef = useRef(null);
  const planningTriggerRef = useRef(null);
  const [cookingSelection, setCookingSelection] = useState(null);
  const cookingReturnFocus = useRef(null);
  const [cookingCompletion, setCookingCompletion] = useState(null);
  const cookingCompletionRef = useRef(null);
  const [cookingDestination, setCookingDestination] = useState(null);
  const cookingDestinationRef = useRef(null);
  const cookingYields = useRef(new Map());
  const suggestedCookingYield = meal => cookingYields.current.get(cookingYieldKey(meal));
  const clearCookingYield = meal => cookingYields.current.delete(cookingYieldKey(meal));

  useEffect(() => {
    if (!cookingSelection && cookingReturnFocus.current) {
      document.getElementById(cookingReturnFocus.current)?.focus();
      cookingReturnFocus.current = null;
    }
  }, [cookingSelection]);

  useEffect(() => {
    if (!receiptOpen) {
      receiptTriggerRef.current?.focus();
      receiptTriggerRef.current = null;
    }
  }, [receiptOpen]);

  const {
    data,
    confirmedData,
    dataRef,
    actionDataRef,
    canQueueOffline,
    publishPendingProjection,
    clearPendingProjection,
    getPendingProjection,
    cacheKeyRef,
    cacheWarning,
    setCacheWarning,
    clearConfirmedRows,
    getConfirmedRows,
    commit
  } = usePersistence({
    client: supabase,
    emptyData,
    demoData,
    normalize,
    setMessage
  });

  const queueRef = useRef(Promise.resolve());
  const mutationRef = useRef(null);
  const retryFormsRef = useRef(new Map());
  const pendingAdjustmentRef = useRef(null);
  const adjustmentReadRef = useRef(null);
  const pendingPlansRef = useRef(new Set());
  const fileActionRef = useRef(null);
  const fileDraftsRef = useRef(new Map());
  const processingRef = useRef(false);
  const outboxCycleRef = useRef(null);
  const outboxRefreshRef = useRef(null);
  const [outboxWakeVersion, setOutboxWakeVersion] = useState(0);

  const [mutationBusy, setMutationBusy] = useState(false);
  const [adjustmentPending, setAdjustmentPending] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const [mealBusy, setMealBusy] = useState(false);

  /* ----- Zustand + Synchronisierung ----- */

  const {
    tab, setTab, search, setSearch,
    scanTarget, setScanTarget, resetNavigationUi
  } = useNavigationUi();

  const {
    stockView, setStockView, stockForm, setStockForm,
    showStockForm, setShowStockForm, scanned, setScanned,
    scanQty, setScanQty, scanLocationId, setScanLocationId,
    resetInventoryUi
  } = useInventoryUi();

  const {
    freezerView, setFreezerView, mealForm, setMealForm,
    mealSort, setMealSort, mealCat, setMealCat,
    mealStatus, setMealStatus, showMealForm, setShowMealForm,
    mealIngredients, setMealIngredients, editIngredients, setEditIngredients,
    openRecipes, setOpenRecipes, mealPhotoFile, setMealPhotoFile,
    mealPhotoPreview, mealPdfFile, setMealPdfFile, mealFileKey,
    setMealFileKey, editPhotoFile, setEditPhotoFile, editPhotoRemove,
    setEditPhotoRemove, editPdfFile, setEditPdfFile, editPdfRemove,
    setEditPdfRemove, resetFreezerUi
  } = useFreezerUi();

  const {
    catalogForm, setCatalogForm, offerPrice, setOfferPrice,
    openHistory, setOpenHistory, resetCatalogUi
  } = useCatalogUi();

  const {
    shoppingName, setShoppingName, resetShoppingUi
  } = useShoppingUi();

  const {
    spendingMode, setSpendingMode, spendMonth, setSpendMonth, purchaseForm, setPurchaseForm,
    resetSpendingUi
  } = useSpendingUi();

  const {
    cookPicker, setCookPicker, pickerDay, setPickerDay,
    todayStr, setTodayStr, resetPlanningUi
  } = usePlanningUi();

  const {
    editing, setEditing, startEdit, isEditing,
    cancelEdit
  } = useEditing({
    dataRef: actionDataRef, setEditIngredients, setEditPhotoFile, setEditPhotoRemove,
    setEditPdfFile, setEditPdfRemove
  });

  function resetHouseholdUi({ preserveTab = false } = {}) {
    clearConfirmedRows();
    outboxCycleRef.current = null;
    outboxRefreshRef.current = null;
    setOutboxWakeVersion(0);
    mutationRef.current = null;
    fileActionRef.current = null;
    retryFormsRef.current = new Map();
    pendingAdjustmentRef.current = null;
    adjustmentReadRef.current = null;
    pendingPlansRef.current = new Set();
    setAdjustmentPending(false);
    fileDraftsRef.current = new Map();
    queueRef.current = Promise.resolve();
    processingRef.current = false;
    setMutationBusy(false);
    setPlanBusy(false);
    setCacheWarning(false);
    setFileUrls({});
    setMealBusy(false);
    receiptTriggerRef.current = null;
    // A verified household reconnect also resets this UI. Allow its scoped
    // receipt to be restored again once the storage contract is ready.
    receiptResumeCheckedRef.current = null;
    setReceiptOpen(false);
    cookingReturnFocus.current = null;
    cookingYields.current.clear();
    cookingCompletionRef.current = null;
    setCookingCompletion(null);
    cookingDestinationRef.current = null;
    setCookingDestination(null);
    setCookingSelection(null);
    resetNavigationUi({ preserveTab });
    setSelectedRecipeId(null);
    setDemoCookingScope(null);
    resetInventoryUi();
    resetFreezerUi();
    resetCatalogUi();
    resetShoppingUi();
    resetSpendingUi();
    resetPlanningUi();
    cancelEdit();
  }

  function resetSessionState(userId) {
    sessionEpochRef.current += 1;
    loadEpochRef.current += 1;
    membershipRequestRef.current += 1;
    cacheKeyRef.current = null;
    activeUserRef.current = userId;
    hidRef.current = null;
    readyRef.current = false;
    logoutPendingRef.current = false;
    removeRealtimeChannel();
    resetHouseholdUi();
    setSessionVersion(v => v + 1);
    setHousehold(null);
    setCloudReady(false);
    setCloudLoading(false);
    setMessage('');
    setBusy(false);
    setPassword('');
    setEmail('');
    setHouseName(null);
    setJoinCode('');
    commit(emptyData());
  }

  // Bewegung protokollieren (innerhalb von update())
  const logMove = (...args) => recordMovement(!supabase, userName, ...args);

  /* ----- Effekte ----- */

  function cleanupAuthSession() {
    clearConfirmedRows();
    sessionEpochRef.current += 1;
    loadEpochRef.current += 1;

    cacheKeyRef.current = null;
    activeUserRef.current = null;
    hidRef.current = null;
    readyRef.current = false;

    removeRealtimeChannel();
  }

  const {
    session, setSession, authMode, setAuthMode, email, setEmail, password, setPassword,
    checkingRecovery, isRecovering, completeRecovery, requestEmailChange,
    activeUserRef, sessionEpochRef, sessionVersion, setSessionVersion, isCurrentSession, auth
  } = useAuthSession({
    setBusy, setMessage, onSessionReset: resetSessionState, onSessionCleanup: cleanupAuthSession,
    t: (...args) => translateShell(...args)
  });

  const locale = useLocalePreference(session?.user?.id, localeCatalogs);
  const { t: translateShell, formats } = locale;

  const mixedStorageRequested = import.meta.env.VITE_MIXED_STORAGE_ENABLED === 'true';
  const normalizedStorageRequested = import.meta.env.VITE_NORMALIZED_STORAGE_ENABLED === 'true';
  const mixedStorageEnabled = OUTBOX_ENABLED && mixedStorageRequested;
  // Experimental transport only for the disposable loopback test stack. A
  // durable membership-scoped outbox and coordinated rollout are still needed.
  const privateTransportTestEnabled = import.meta.env.VITE_PRIVATE_REALTIME_ENABLED === 'true' &&
    import.meta.env.VITE_SUPABASE_URL === 'http://127.0.0.1:54321';
  const {
    hidRef,
    loadEpochRef,
    readyRef,
    cloudReady,
    setCloudReady,
    realtimeConfirmed,
    privateMembershipId,
    cloudLoading,
    setCloudLoading,
    captureScope,
    isCurrentScope,
    removeRealtimeChannel,
    getRealtimeRevision,
    offlineReady,
    isOutboxScope,
    getOfflineRows,
    loadCloud
  } = useCloudSync({
    mixedStorageEnabled,
    privateRealtimeEnabled: privateTransportTestEnabled,
    normalizedStorageEnabled: OUTBOX_ENABLED && normalizedStorageRequested,
    offlineSnapshotsEnabled: OUTBOX_ENABLED && (!normalizedStorageRequested || mixedStorageEnabled),
    storageContractGateEnabled: import.meta.env.VITE_STORAGE_CONTRACT_GATE_ENABLED === 'true' ||
      normalizedStorageRequested || mixedStorageRequested,
    reconnectVersion: outboxWakeVersion,
    canReloadOutbox: () =>
      !mutationRef.current &&
      !fileActionRef.current &&
      !processingRef.current &&
      !logoutPendingRef.current &&
      !(
        pendingAdjustmentRef.current?.draft &&
        !pendingAdjustmentRef.current.accepted
      ),
    activeUserRef,
    sessionEpochRef,
    isCurrentSession,
    cacheKeyRef,
    dataRef,
    adjustmentReadRef,
    resetHouseholdUi,
    setMessage,
    t: translateShell,
    commit,
    normalize,
    emptyData,
    defaultCategories,
    toRows: (data, hid) => toRows(data, hid, CLIENT_ID),
    fromRows,
    KINDS,
    KEY_BY_KIND,
    CLIENT_ID
  });

  const userName = session?.user?.email?.split('@')[0] || '';

  const {
    household, setHousehold, houseName, setHouseName, joinCode, setJoinCode,
    membershipRequestRef, createHome, joinHome, membershipStatus, householdEntry, retryMembership
  } = useHousehold({
    t: translateShell,
    createHomesInV2: canCreateNormalizedHouseholds({
      optedIn: import.meta.env.VITE_NEW_HOUSEHOLDS_V2 === 'true',
      outboxEnabled: OUTBOX_ENABLED, mixedStorageEnabled, normalizedStorageEnabled: normalizedStorageRequested
    }),
    offlineSnapshotsEnabled: OUTBOX_ENABLED,
    userId: session?.user?.id, sessionVersion, activeUserRef, sessionEpochRef,
    setBusy, setMessage, loadCloud,
    isHouseholdChangeBlocked: () => mutationRef.current || fileActionRef.current || logoutPendingRef.current
  });

  const onboarding = useOnboarding({
    cloudEnabled: Boolean(supabase),
    verified: cloudReady && realtimeConfirmed,
    projectUrl: import.meta.env.VITE_SUPABASE_URL,
    userId: session?.user?.id,
    householdId: household?.id,
    sessionVersion
  });

  const { fileUrls, setFileUrls } = useSignedFileUrls({
    supabase,
    freezerMeals: data.freezerMeals,
    household,
    cloudReady,
    captureScope,
    isCurrentScope
  });

  const { logout, logoutPendingRef } = useLogout({
    t: translateShell,
    activeUserRef, sessionEpochRef, isCurrentSession, queueRef, fileActionRef, processingRef,
    hasDurablePending: async () => {
      if (!OUTBOX_ENABLED || (privateTransportTestEnabled && !privateMembershipId && !cloudReady && !offlineReady)) return false;

      const records = await readPendingOutbox(
        import.meta.env.VITE_SUPABASE_URL,
        captureScope()
      );

      return records.length > 0;
    },
    hasPendingDrafts: () => (
      (
        pendingAdjustmentRef.current &&
        (
          !OUTBOX_ENABLED ||
          (
            pendingAdjustmentRef.current.draft &&
            !pendingAdjustmentRef.current.accepted
          )
        )
      ) || retryFormsRef.current.size || fileDraftsRef.current.size || receiptOpen || cookingCompletion || cookingDestination ||
        stockForm.name.trim() || mealForm.name.trim() || catalogForm.name.trim() ||
        shoppingName.trim() || purchaseForm.amount.trim() || purchaseForm.note.trim() || editing || cookPicker || pickerDay
    ),
    onSignedOut: async () => {
      if (privateTransportTestEnabled && !privateMembershipId && !cloudReady && !offlineReady) return;
      clearCookingDraft(cookingDraftScope(import.meta.env.VITE_SUPABASE_URL, session?.user?.id, household?.id, privateMembershipId));
      try { await clearReceiptDraft(receiptDraftScope(session?.user?.id, household?.id, privateMembershipId)); } catch { /* Session still ends; local draft is scoped and expires. */ }
    },
    resetSessionState, setSession, setBusy, setMessage
  });

  const writeDependencies = {
    supabase,
    dataRef,
    queueRef,
    mutationRef,
    retryFormsRef,
    pendingAdjustmentRef,
    adjustmentReadRef,
    fileActionRef,
    processingRef,
    logoutPendingRef,
    setMutationBusy,
    setAdjustmentPending,
    setMessage,
    captureScope,
    isCurrentScope,
    commit,
    normalize,
    syncAutoShopping,
    KINDS,
    KEY_BY_KIND,
    CLIENT_ID
  };

  const outboxEnabled = Boolean(
    supabase && OUTBOX_ENABLED
  );

  // Cloud readiness alone does not establish that the
  // persistent outbox has completed startup recovery.
  const outboxStarting =
    outboxEnabled &&
    (cloudReady || offlineReady) &&
    outboxWakeVersion === 0;

  const allowQueuedEdits =
    outboxEnabled &&
    canQueueOffline &&
    (offlineReady || navigator.onLine === false);

  const legacyCoordinator =
    createWriteCoordinator(writeDependencies);

  const coordinator = outboxEnabled
    ? {
        ...legacyCoordinator,
        ...createDurableWriteCoordinator({
          ...writeDependencies,
          t: translateShell,
          projectUrl: import.meta.env.VITE_SUPABASE_URL,
          publicKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          getConfirmedRows: () =>
            getConfirmedRows() ?? getOfflineRows(),
          isCurrentScope: isOutboxScope,
          canDispatch: () => readyRef.current,
          verifyStorageVersion: mixedStorageEnabled,
          getPendingProjection,
          publishPendingProjection,
          clearPendingProjection,
          getRealtimeRevision,
          outboxCycleRef,
          outboxRefreshRef,
          notifyOutboxChanged: () => setOutboxWakeVersion(
            version => version + 1
          ),
          commitConfirmedRows: rows => commit(
            dataRef.current.storageVersion === 2
              ? readStorageSnapshot(rows, dataRef.current.householdId, 2)
              : fromRows(structuredClone(rows)),
            { replaceRows: rows }
          )
        })
      }
    : legacyCoordinator;

  const {
    formRetry,
    applyConfirmed,
    update,
    adjustInventory,
    runInventoryWorkflow,
    retryInventoryAdjustment
  } = coordinator;

  useOutboxStartup({
    enabled: outboxEnabled,
    cloudReady: cloudReady || offlineReady,
    userId: session?.user?.id,
    householdId: household?.id,
    membershipId: privateMembershipId,
    projectUrl: import.meta.env.VITE_SUPABASE_URL,
    requestRefresh: coordinator.requestOutboxRefresh,
    resume: coordinator.resumeOutbox,
    inspect: coordinator.getOutboxSchedule,
    wakeVersion: outboxWakeVersion,
    blocked: mutationBusy || planBusy || mealBusy || busy
  });

  // Save exactly one layout through the existing guarded write coordinator.
  function saveKitchenLayout(nextLayout, expectedLayout, onSaved) {
    try {
      const next = replaceKitchenLayout(dataRef.current, expectedLayout, nextLayout);
      if (!supabase) {
        return commit(applyLocalKitchenAutoLocations(dataRef.current, expectedLayout, next.kitchenLayouts[0]));
      }
      if (!cloudReady || navigator.onLine === false || adjustmentPending || mutationBusy || outboxStarting) {
        setMessage(translateShell('inventory.kitchen.cloudRequired'));
        return false;
      }
      return dataRef.current.storageVersion === 2
        ? runInventoryWorkflow('save_normalized_kitchen_layout_with_locations', kitchenAutoLocationRequest(expectedLayout, next.kitchenLayouts[0]), onSaved)
        : runInventoryWorkflow('save_kitchen_layout', { expected: expectedLayout ?? null, next: next.kitchenLayouts[0] }, onSaved);
    } catch {
      setMessage(translateShell('inventory.kitchen.saveCheckDraft'));
      return false;
    }
  }

  function resetDemo() {
    if (confirm(translateShell('shell.footer.confirmResetDemo'))) {
      commit(demoData());
    }
  }

  /* ----- Dateien (Rezeptfoto / PDF) ----- */

  const {
    beginFileAction,
    currentFileAction,
    finishFileAction,
    getFileDraft,
    prepareFiles
  } = createFileStorage({
    supabase,
    household,
    captureScope,
    isCurrentScope: outboxEnabled
      ? isOutboxScope
      : isCurrentScope,
    durableAttachments: outboxEnabled,
    fileActionRef,
    fileDraftsRef,
    mutationRef,
    pendingAdjustmentRef,
    logoutPendingRef,
    processingRef,
    retryFormsRef,
    setMealBusy,
    setMessage
  });

  /* ----- Barcode ----- */

  const {
    handleScan,
    saveScanned
  } = createBarcodeActions({
    onStockSaved: () => onboarding.change({ type: 'complete', step: 'firstProduct' }),
    t: translateShell,
    supabase,
    captureScope,
    isCurrentScope,
    scanTarget,
    setScanTarget,
    setMessage,
    dataRef: actionDataRef,
    scanLocationId,
    setScanned,
    setScanQty,
    setShowStockForm,
    setStockForm,
    setCatalogForm,
    onCatalogBarcodeMatch: product => setSearch(product.name),
    scanned,
    scanQty,
    adjustInventory,
    runInventoryWorkflow,
    update,
    logMove,
    formRetry
  });

  const {
    addStock,
    addCategory,
    renameLocation,
    deleteCategory,
    saveStock,
    consumeStock,
    deleteStock
  } = createInventoryActions({
    onStockSaved: () => onboarding.change({ type: 'complete', step: 'firstProduct' }),
    t: translateShell,
    supabase,
    dataRef: actionDataRef,
    stockForm,
    setStockForm,
    setShowStockForm,
    setScanned,
    setMessage,
    editing,
    setEditing,
    runInventoryWorkflow,
    adjustInventory,
    update,
    logMove,
    formRetry
  });

  /* ----- Aktionen: Gefrierschrank ----- */

  const {
    addShopping,
    addMissingRecipeIngredients,
    addRecommendedShortages,
    toggleShopping,
    registerReviewedShoppingPurchase,
    changeQty,
    saveShopping,
    clearDone,
    deleteItem,
    restoreItem,
    offerMissing,
    reportCookingResult
  } = createShoppingActions({
    t: translateShell, formats,
    supabase,
    dataRef: actionDataRef,
    shoppingName,
    setShoppingName,
    setEditing,
    editing: outboxEnabled ? editing : null,
    setMessage,
    runInventoryWorkflow,
    update,
    formRetry
  });

  const {
    addMeal,
    saveMeal,
    createRecipe,
    saveLibraryRecipe,
    deleteLibraryRecipe
  } = createRecipeActions({
    t: translateShell,
    supabase,
    dataRef: actionDataRef,
    mealForm,
    mealIngredients,
    mealPhotoFile,
    mealPdfFile,
    beginFileAction,
    getFileDraft,
    prepareFiles,
    currentFileAction,
    fileDraftsRef,
    setMealForm,
    setMealPhotoFile,
    setMealPdfFile,
    setMealFileKey,
    setMealIngredients,
    setShowMealForm,
    offerMissing,
    finishFileAction,
    runInventoryWorkflow,
    update,
    logMove,
    formRetry,
    setMessage,
    editIngredients,
    editPhotoRemove,
    editPdfRemove,
    editPhotoFile,
    editPdfFile,
    editing,
    setEditing
  });

  const {
    takeMeal,
    addMealPortion,
    recookMeal,
    deleteMeal,
    moveMeal,
    transferPortions
  } = createFreezerActions({
    t: translateShell,
    supabase,
    dataRef: actionDataRef,
    adjustInventory,
    update,
    logMove,
    runInventoryWorkflow,
    offerMissing: reportCookingResult,
    suggestedCookingYield, clearCookingYield, requestCookingFreezer,
    setMessage
  });

  /* ----- Aktionen: Angebote ----- */

  const normalizedOfferRead = useNormalizedOffers(supabase, household?.id, session?.user?.id, data.storageVersion === 2 && cloudReady);
  const normalizedOffers = { ...normalizedOfferRead,
    locations: data.storageVersion === 2 ? selectNormalizedLocationOptions(data) : [] };

  const {
    addCatalog,
    saveCatalog,
    saveContextualProductPrice,
    saveFullProduct,
    addToStock,
    savePrice,
    deletePrice,
    deleteCatalog,
    startNormalizedCatalogEdit
  } = createCatalogActions({
    normalizedOffers,
    t: translateShell,
    supabase,
    dataRef: actionDataRef,
    setMessage,
    catalogForm,
    setCatalogForm,
    offerPrice,
    setOfferPrice,
    setEditing,
    editing: outboxEnabled ? editing : null,
    runInventoryWorkflow,
    update,
    logMove,
    formRetry
  });

  // Bewertung eines Preises (Ã¼ber den Grundpreis, damit PackungsgrÃ¶ÃŸen egal sind)
  const getOfferStock = p => offerStock(data.stock, p);

  const {
    processPlans
  } = createPlanProcessor({
    t: translateShell, formats,
    supabase,
    readyRef,
    processingRef,
    mutationRef,
    pendingAdjustmentRef,
    fileActionRef,
    logoutPendingRef,
    captureScope,
    isCurrentScope,
    dataRef,
    pendingPlansRef,
    setPlanBusy,
    adjustmentReadRef,
    applyConfirmed,
    KEY_BY_KIND,
    update,
    logMove,
    setMessage
  });

  const durablePlanProcessor = createDurablePlanProcessor({
    t: translateShell, formats,
    normalized: data.storageVersion === 2,
    getAutomaticFrom: () => readPlanAutomaticFrom(supabase),
    readyRef,
    processingRef,
    mutationRef,
    pendingAdjustmentRef,
    fileActionRef,
    logoutPendingRef,
    captureScope,
    isCurrentScope,
    getConfirmedRows,
    runInventoryWorkflow,
    update,
    setMessage
  });

  usePlanScheduler({
    cloudReady,
    todayStr,
    setTodayStr,
    processPlans: data.storageVersion === 2 || outboxEnabled
      ? durablePlanProcessor.processPlans
      : processPlans
  });

  const {
    setCook,
    removeCook,
    cookDone
  } = createCookingActions({
    t: translateShell,
    supabase,
    dataRef: actionDataRef,
    update,
    formRetry,
    runInventoryWorkflow,
    logMove,
    offerMissing: reportCookingResult,
    suggestedCookingYield, clearCookingYield, requestCookingFreezer, setMessage
  });

  /* ----- Ausgaben ----- */

  const {
    addPurchaseFree,
    buyProduct,
    deletePurchase
  } = createPurchaseActions({
    t: translateShell, formats,
    supabase,
    purchaseForm,
    setPurchaseForm,
    setMessage,
    runInventoryWorkflow,
    update,
    logMove,
    formRetry
  });

  /* ----- Abgeleitete Daten ----- */

  const expenseVoids = useNormalizedExpenseVoids(supabase, household?.id, data.storageVersion === 2 && cloudReady);

  const {
    mealsView, freezerLogAll, stockLogAll,
    freezerLog, stockLog, catalogView, expiring, resolvedStock,
    lowCount, totalPortions, totalStockUnits,
    days, planByDate, plannedByMeal, monthPurchases, effectivePurchases,
    spendTotal, saveTotal, spendByShop,
    last6, maxMonth, legendShops,
    locations, effectiveScanLocationId, needs, cookBySlot, stockGroups
  } = useHouseholdSelectors({
    data, search, mealSort, mealCat, mealStatus,
    todayStr, spendMonth, scanLocationId, expenseVoids: expenseVoids.ids, locale: locale.locale
  });

  const recipeCostContext = useMemo(() => data.storageVersion === 2 ? (createRecipeCostContext(confirmedData, {
    householdId: household?.id, confirmed: cloudReady && expenseVoids.confirmed,
    voided: expenseVoids.ids, cutoff: todayStr, pricing: normalizedOfferRead.pricing, pricingReady: normalizedOfferRead.ready
  }) ?? null) : undefined, [data.storageVersion, confirmedData, household?.id, cloudReady, expenseVoids.confirmed, expenseVoids.ids, todayStr, normalizedOfferRead.pricing, normalizedOfferRead.ready]);

  const kitchenLayout = data.kitchenLayouts?.[0];
  const displayLocations = useMemo(() => withKitchenLocationNames(locations, kitchenLayout), [locations, kitchenLayout]);
  const displayStock = useMemo(() => withKitchenStockLocationNames(resolvedStock, displayLocations), [resolvedStock, displayLocations]);

  const priceHistory = useMemo(() => cloudReady && confirmedData?.householdId === household?.id &&
    normalizedOfferRead.ready && expenseVoids.confirmed ? productPriceTimeline({
      data: confirmedData, pricing: normalizedOfferRead.pricing, voided: expenseVoids.ids, today: todayStr
    }) : null, [cloudReady, confirmedData, household?.id, normalizedOfferRead.ready, normalizedOfferRead.pricing,
      expenseVoids.confirmed, expenseVoids.ids, todayStr]);

  const allProjectedOffers = data.storageVersion === 2
    ? projectNormalizedOffers(data.products, normalizedOfferRead.pricing, priceHistory) : data.catalog;
  const trackedOffers = data.storageVersion === 2
    ? allProjectedOffers.filter(product => product.hasReferencePrice) : allProjectedOffers;
  const untrackedOffers = data.storageVersion === 2
    ? allProjectedOffers.filter(product => !product.hasReferencePrice) : [];
  const projectedOffersById = new Map(trackedOffers.map(product => [product.id, product]));
  const offersForDisplay = data.storageVersion === 2
    ? catalogView.map(product => projectedOffersById.get(product.id)).filter(Boolean) : catalogView;

  // Only the disposable private v2 client uses these guarded settings RPCs.
  // Never turn a lost pin into an unguarded legacy client.
  const scopedSettingsEnabled = privateTransportTestEnabled && (!cloudReady || data.storageVersion === 2 || Boolean(privateMembershipId));
  const settingsMembership = scopedSettingsEnabled ? (cloudReady ? privateMembershipId ?? null : null) : undefined;
  const settingsKey = JSON.stringify([session?.user?.id ?? 'local', household?.id ?? 'none', scopedSettingsEnabled ? settingsMembership : 'legacy']);
  const settingsClient = useMemo(() => membershipSettingsClient(supabase, {
    enabled: scopedSettingsEnabled, householdId: household?.id, membershipId: settingsMembership
  }), [scopedSettingsEnabled, household?.id, settingsMembership]);
  const promotionRead = useActivePromotions(settingsClient, household?.id, session?.user?.id, data.storageVersion === 2 && cloudReady);
  const confirmedPromotionData = cloudReady && confirmedData?.householdId === household?.id && confirmedData?.storageVersion === 2 && normalizedOfferRead.ready ? confirmedData : null;
  const promotionProducts = confirmedPromotionData ? projectNormalizedOffers(confirmedPromotionData.products, normalizedOfferRead.pricing) : [];
  const promotionStock = confirmedPromotionData ? selectResolvedStock(confirmedPromotionData) : [];
  const promotionShopping = confirmedPromotionData ? selectShoppingItems(projectShoppingState({ ...confirmedPromotionData, stock:promotionStock })) : [];
  // Match server and notification date checks, including around midnight abroad.
  const promotionToday = consumptionCalendarDate();
  const currentPromotions = promotionRead.ready && confirmedPromotionData
    ? promotionRows(promotionRead.items, promotionProducts, promotionStock, promotionShopping, promotionToday) : [];
  const center = useNotificationCenter({
    client: supabase, consumptionClient: settingsClient, householdId: household?.id, userId: session?.user?.id, membershipId: settingsMembership, ready: cloudReady,
    enabled: tab === 'notifications', stock: displayStock, inventoryVersion: data.stock, meals: data.freezerMeals,
    activePromotions: data.storageVersion === 2 ? currentPromotions : undefined,
    offers: data.storageVersion === 2 ? (normalizedOfferRead.ready ? projectNormalizedOffers(data.products, normalizedOfferRead.pricing) : []) : data.catalog
  });
  const shoppingNow = useShoppingClock(data.shopping);

  const shoppingProjection =
    supabase || hasExpiredShoppingDismissal(data, shoppingNow)
      ? projectShoppingState({ ...data, stock: resolvedStock }, shoppingNow)
      : data;

  const storedShopping = new Map(
    data.shopping.map(item => [item.id, item])
  );

  const shoppingItems = selectShoppingItems(shoppingProjection)
    .map(item => ({
      ...item,
      purchaseReady: (!item.stockId || data.stock.some(stock => stock.id === item.stockId &&
        (item.auto || (!item.id.startsWith('restock:') && !storedShopping.get(item.id)?.unit) || storedShopping.get(item.id)?.unit === stock.unit))) && (
        !supabase || (item.auto && !!item.stockId && item.id === 'auto:' + item.stockId) ||
        matchesShoppingPurchase(storedShopping.get(item.id), item)
      )
    }));
  const doneCount = shoppingItems.filter(isShoppingCompleted).length;
  // The estimate and the confirmed ledger share the same committed snapshot.
  // Never subtract optimistic purchases from a confirmed budget.
  const forecastData = confirmedPromotionData && expenseVoids.confirmed && promotionRead.ready
    ? confirmedPromotionData : null;
  const forecastContext = data.storageVersion === 2 && supabase && household?.id ? {
    client: settingsClient, householdId: household.id, userId: session?.user?.id,
    enabled: Boolean(forecastData), pricingReady: normalizedOfferRead.ready,
    voidsReady: expenseVoids.confirmed, promotionReady: promotionRead.ready,
    pricing: normalizedOfferRead.pricing, voided: expenseVoids.ids,
    promotions: forecastData ? promotionRead.items : []
  } : null;
  const forecastItems = forecastData ? selectShoppingItems(projectShoppingState({
    ...forecastData, stock: selectResolvedStock(forecastData)
  }, shoppingNow)) : [];
  const forecastPurchases = forecastData ? forecastData.purchases.filter(p => !expenseVoids.ids.has(p.id)) : null;


  const {
    reservedFor,
    savePlan,
    removePlan,
    fillPlan
  } = createPlanActions({
    t: translateShell,
    dataRef: actionDataRef,
    days,
    planByDate,
    update,
    runInventoryWorkflow,
    formRetry,
    setMessage
  });

  const editRecipeIngredients = mealId => {
    setMealStatus('all');
    setMealCat('');
    setSearch('');
    setFreezerView('stock');
    setTab('freezer');
    startEdit('meal', mealId);
  };

  const recipeStockAssignmentEnabled =
    isStructuredRecipeEditingEnabled(Boolean(supabase), import.meta.env.VITE_STRUCTURED_RECIPE_EDITING);

  function saveRecipeStockAssignment(request) {
    if (!recipeStockAssignmentEnabled) return false;
    try {
      const { meal, ingredients } = planRecipeStockAssignment(actionDataRef.current, request);
      if (ingredients === meal.recipeIngredients) return true;
      if (supabase) {
        if (actionDataRef.current.storageVersion === 2) {
          if (request.productId !== undefined || request.allocations || typeof request.reuseMapping === 'boolean' || meal.shoppingIntents?.length) {
            const changes = { recipeIngredients: ingredients };
            const linkedShopping = linkedShoppingForRecipeEdit(actionDataRef.current,meal,changes);
            return runInventoryWorkflow('mutate_normalized_recipe', {
              id: meal.id, expected: meal, changes, ...(linkedShopping ? {linkedShopping} : {})
            });
          }
          return runInventoryWorkflow('assign_normalized_recipe_stock', request);
        }
        return runInventoryWorkflow('edit_inventory_item',
          inventoryEditPayload('meal', meal, { recipeIngredients: ingredients }));
      }
      return update(draft => {
        draft.freezerMeals.find(item => item.id === meal.id).recipeIngredients = ingredients;
      });
    } catch (error) {
      setMessage(error instanceof RangeError ? translateShell('recipes.assignment.check') : error.message);
      return false;
    }
  }

  function saveRecipeCostExclusion(request) {
    if (!recipeStockAssignmentEnabled || editingDisabled || adjustmentPending || actionDataRef.current.storageVersion !== 2) return false;
    try {
      const current = actionDataRef.current;
      const {meal,ingredients} = planRecipeCostExclusion(current,request);
      if (ingredients === meal.recipeIngredients) return true;
      const changes = {recipeIngredients:ingredients};
      const linkedShopping = linkedShoppingForRecipeEdit(current,meal,changes);
      return runInventoryWorkflow('mutate_normalized_recipe',{
        id:meal.id, expected:meal, changes, ...(linkedShopping ? {linkedShopping} : {})
      });
    } catch {
      setMessage(translateShell('recipes.library.changed'));
      return false;
    }
  }

  const searchBox = (placeholder, t) => (
    <SearchBox placeholder={placeholder} search={search} setSearch={setSearch} t={t}/>
  );

  const viewSwitch = (view, setView, logCount, resetSearch = true, showLayout = false) => (
    <InventoryViewSwitch
      view={view} setView={setView} logCount={logCount}
      resetSearch={resetSearch} setSearch={setSearch} showLayout={showLayout}
    />
  );

  const navigationDisabled = receiptOpen || Boolean(cookingCompletion || cookingDestination) || (!!supabase && (outboxStarting || mutationBusy || planBusy || mealBusy || busy));
  const editingDisabled = !!supabase && ((!cloudReady && !offlineReady) || outboxStarting || mutationBusy || (adjustmentPending && !allowQueuedEdits) || planBusy || mealBusy || busy);

  const dashboardActionsDisabled = navigationDisabled || editingDisabled || Boolean(scanTarget || pickerDay || cookPicker);
  const guideDisabled = dashboardActionsDisabled || adjustmentPending || Boolean(editing);
  const guideOffer = !supabase ? firstLocalVisit ? 'local' : null : householdEntry;
  const guideTarget = {
    locations: 'stock', firstProduct: 'stock', kitchen: 'stock',
    freezer: 'freezer', recipes: 'recipes', shopping: 'shopping'
  };
  const showRecipeDemo = Boolean(onboarding.key && onboarding.step === 'recipes' && tab === 'recipes');
  const showGuideContext = onboarding.step && guideTarget[onboarding.step] === tab;
  const canOpenReceipt = !receiptOpen && !cookingCompletion && !cookingDestination && !editingDisabled && !adjustmentPending &&
    (!supabase || household) && !scanTarget && !pickerDay && !cookPicker;

  const receiptScope = !supabase ? 'local-demo' : privateTransportTestEnabled && !privateMembershipId && !cloudReady && !offlineReady ? null : receiptDraftScope(session?.user?.id, household?.id, privateMembershipId);
  useEffect(() => {
    if (!receiptScope || !canOpenReceipt || receiptResumeCheckedRef.current === receiptScope || !globalThis.indexedDB) return undefined;
    let active = true;
    void readReceiptDraft(receiptScope).then(draft => {
      if (active) {
        receiptResumeCheckedRef.current = receiptScope;
        if (draft?.photo || (draft?.phase === 'invoice' && draft.invoiceDraft)) setReceiptOpen(true);
      }
    }).catch(() => { if (active) receiptResumeCheckedRef.current = receiptScope; });
    return () => { active = false; };
  }, [receiptScope, canOpenReceipt]);

  function openReceipt(event) {
    if (canOpenReceipt) {
      receiptTriggerRef.current = event.currentTarget;
      setReceiptOpen(true);
    }
  }

  const preparedFreezerMeals = data.freezerMeals.filter(meal => !isFreezerIngredient(meal));

  const cookingScope = !supabase ? 'local' : session?.user?.id && household?.id && (cloudReady || offlineReady)
    ? JSON.stringify([session.user.id, household.id, sessionVersion, ...(privateMembershipId ? [privateMembershipId] : [])]) : null;
  const cookingPersistenceScope = !supabase ? 'local-demo' : privateTransportTestEnabled && !privateMembershipId && !cloudReady && !offlineReady ? null : cookingDraftScope(import.meta.env.VITE_SUPABASE_URL, session?.user?.id, household?.id, privateMembershipId);
  const activeCookingMeal = cookingScope && cookingSelection?.scope === cookingScope
    ? data.freezerMeals.find(meal => meal.id === cookingSelection.mealId) : null;

  useEffect(() => {
    if (!cookingScope || !cookingPersistenceScope || cloudLoading || cookingSelection?.scope === cookingScope) return;
    const saved = restoreCookingDraft(cookingPersistenceScope, data.freezerMeals, data.cooks);
    if (saved) {
      setCookingSelection({ scope: cookingScope, mealId: saved.mealId, triggerId: saved.triggerId,
        slot: saved.slot, draftId: saved.id });
    }
  }, [cookingScope, cookingPersistenceScope, cloudLoading, cookingSelection, data.freezerMeals, data.cooks]);

  function openDirectCookingCompletion(meal, cook) {
    if (!meal || !cookingScope || dashboardActionsDisabled || adjustmentPending ||
        cookingCompletionRef.current || cookingDestinationRef.current) return false;
    const request = {
      scope: cookingScope,
      mealId: meal.id,
      mealName: meal.name,
      recipeKey: cookingYieldKey(meal),
      cook: cook ? { id: cook.id, slot: cook.slot, instanceId: cook.instanceId } : null,
      servings: suggestedCookingYield(meal) ?? meal.recipeServings,
      requiresYield: hasCookingYield(meal)
    };
    if (!cook && meal.portions > 0) return false;
    cookingCompletionRef.current = request;
    setCookingCompletion(request);
    setMessage('');
    return true;
  }

  function openPlannedCookingCompletion(slot) {
    const cook = actionDataRef.current.cooks.find(cook => cook.slot === slot);
    if (!cook) return;
    const meal = actionDataRef.current.freezerMeals.find(meal => meal.id === cook.mealId);
    return openDirectCookingCompletion(meal, cook);
  }

  function openRecookingCompletion(recipe) {
    const meal = actionDataRef.current.freezerMeals.find(meal => meal.id === recipe.id);
    return openDirectCookingCompletion(meal);
  }

  function closeDirectCookingCompletion() {
    cookingCompletionRef.current = null;
    setCookingCompletion(null);
  }

  function confirmDirectCookingCompletion(quantities) {
    const request = cookingCompletionRef.current;
    if (!request || request.scope !== cookingScope || editingDisabled || adjustmentPending) return false;
    closeDirectCookingCompletion();
    const meal = actionDataRef.current.freezerMeals.find(meal => meal.id === request.mealId);
    if (!meal || cookingYieldKey(meal) !== request.recipeKey) {
      setMessage(translateShell('recipes.completion.recipeChanged'));
      return false;
    }
    if (request.cook) {
      const current = actionDataRef.current.cooks.find(cook => cook.id === request.cook.id);
      if (!current || current.mealId !== meal.id || current.instanceId !== request.cook.instanceId) {
        setMessage(translateShell('recipes.completion.planChanged'));
        return false;
      }
      return cookDone(request.cook.slot, undefined, quantities);
    }
    if (meal.portions > 0) {
      setMessage(translateShell('recipes.completion.noLongerEmpty'));
      return false;
    }
    return recookMeal(meal, undefined, quantities);
  }

  function requestCookingFreezer(details, complete) {
    if (!cookingScope || cookingDestinationRef.current || editingDisabled || adjustmentPending) return false;
    const request = { details, complete, scope: cookingScope };
    cookingDestinationRef.current = request;
    setCookingDestination(request);
    return true;
  }

  function closeCookingDestination() {
    cookingDestinationRef.current = null;
    setCookingDestination(null);
  }

  function confirmCookingDestination(selection) {
    const request = cookingDestinationRef.current;
    if (!request || request.scope !== cookingScope || editingDisabled || adjustmentPending) return false;
    closeCookingDestination();
    return request.complete(selection);
  }

  function openCookingMode(mealId, triggerId, slot) {
    if (dashboardActionsDisabled || !cookingScope || !preparedFreezerMeals.some(meal => meal.id === mealId)) return;
    const meal = preparedFreezerMeals.find(item => item.id === mealId);
    const draftId = crypto.randomUUID();
    const saved = startCookingDraft(cookingPersistenceScope, draftId, meal, data.cooks, triggerId, slot);
    setCookingSelection({ scope: cookingScope, mealId, triggerId, slot, draftId });
    setMessage(saved ? '' : translateShell('recipes.cook.resumeUnavailable'));
  }

  function closeCookingMode(servings) {
    if (hasCookingYield(activeCookingMeal) && Number.isSafeInteger(servings) && servings > 0) {
      cookingYields.current.set(cookingYieldKey(activeCookingMeal), servings);
    }
    if (cookingSelection?.draftId) clearCookingDraft(cookingPersistenceScope, cookingSelection.draftId);
    cookingReturnFocus.current = cookingSelection?.triggerId ?? null;
    setCookingSelection(null);
  }

  function cancelCookingMode() {
    if (activeCookingMeal) clearCookingYield(activeCookingMeal);
    closeCookingMode();
  }

  function finishCookingMode(servings, quantities) {
    if (!activeCookingMeal || editingDisabled || adjustmentPending || cookingDestinationRef.current) return;
    if (hasCookingYield(activeCookingMeal) && Number.isSafeInteger(servings) && servings > 0) {
      cookingYields.current.set(cookingYieldKey(activeCookingMeal), servings);
    }
    setMessage('');
    const onSaved = () => closeCookingMode();
    const matchingCooks = actionDataRef.current.cooks.filter(cook => cook.mealId === activeCookingMeal.id);
    const slot = cookingSelection.slot ?? (matchingCooks.length === 1 ? matchingCooks[0].slot : undefined);
    if (slot !== undefined) {
      if (!matchingCooks.some(cook => cook.slot === slot)) {
        setMessage(translateShell('recipes.completion.planChanged'));
        return;
      }
      return cookDone(slot, onSaved, quantities);
    }
    if (matchingCooks.length > 1 || activeCookingMeal.portions > 0) {
      setMessage(translateShell('recipes.completion.usePlan'));
      return;
    }
    return recookMeal(activeCookingMeal, onSaved, quantities);
  }

  function navigateTo(id) {
    if (receiptOpen || cookingCompletion || cookingDestination) return false;
    onboarding.clearVisit();
    setDemoCookingScope(null);
    setTab(id);
    if (id === 'spending') setSpendingMode('purchases');
    setNotificationTarget(null);
    setSearch('');
    setMessage('');
    setEditing(null);
    return true;
  }

  function openNotification(item) {
    if (!navigateTo(item.destination)) return;
    setNotificationTarget(item);
    if (item.destination === 'stock') {
      setStockView('stock');
      setSearch(item.name);
      focusGuide('[data-notification-stock=' + JSON.stringify(encodeURIComponent(item.entityId)) + ']');
    } else if (item.destination === 'freezer') {
      setFreezerView('stock');
      setMealStatus('all');
      setMealCat('');
      setSearch(item.name);
      focusGuide('[data-freezer-meal-id=' + JSON.stringify(item.entityId) + ']');
    } else if (item.destination === 'offers') {
      focusGuide(item.promotionId ? '[data-notification-promotion=' + JSON.stringify(encodeURIComponent(item.promotionId)) + ']' :
        '[data-notification-offer=' + JSON.stringify(encodeURIComponent(item.entityId)) + ']');
    }
  }

  function focusGuide(selector = '[data-onboarding-heading]') {
    setGuideFocus({ selector });
  }

  function openGuide(restart = false) {
    if (guideDisabled || !onboarding.key || !navigateTo('home')) return;
    const status = onboarding.progress.status;
    if (restart) onboarding.change({ type: 'restart' });
    else if (status === 'notStarted') onboarding.change({ type: 'start' });
    else if (status === 'dismissed') onboarding.change({ type: 'resume' });
    focusGuide();
  }

  function dismissGuide() {
    if (!guideDisabled && onboarding.change({ type: 'dismiss' })) focusGuide('main h1');
  }

  function openGuideStep(step) {
    if (guideDisabled || !guideTarget[step] || !navigateTo(guideTarget[step])) return;
    if (!onboarding.visit(step)) return;
    if (guideTarget[step] === 'stock') setStockView('stock');
    if (guideTarget[step] === 'freezer') setFreezerView('layout');
    if (step === 'recipes') setSelectedRecipeId(null);
    if (step === 'firstProduct') {
      focusGuide('[data-onboarding-stock-entry]');
    } else {
      focusGuide('main h1');
    }
  }

  function backToGuide() {
    if (!guideDisabled && navigateTo('home')) focusGuide();
  }

  function resolveGuideStep(type, step) {
    if (guideDisabled || !onboarding.change({ type, step })) return;
    focusGuide(tab === 'home' ? '[data-onboarding-heading]' : '[data-onboarding-context-heading]');
  }

  if (supabase && (checkingRecovery || isRecovering)) {
    return <AppLocale.Provider value={locale}><PasswordRecoveryView
      checking={checkingRecovery} busy={busy} onComplete={completeRecovery} onCancel={logout} message={message}
    /></AppLocale.Provider>;
  }

  if (supabase && !session) {
    return (
      <AppLocale.Provider value={locale}><AuthView
        authMode={authMode} setAuthMode={setAuthMode}
        email={email} setEmail={setEmail}
        password={password} setPassword={setPassword}
        busy={busy} auth={auth} message={message}
      /></AppLocale.Provider>
    );
  }

  const cookingDestinationDialog = cookingDestination && cookingDestination.scope === cookingScope && (
    <CookingFreezerDialog unifiedPortions={data.storageVersion === 2} details={cookingDestination.details} layouts={data.freezerLayouts ?? []}
      disabled={editingDisabled || adjustmentPending} onClose={closeCookingDestination}
      onConfirm={confirmCookingDestination}/>
  );

  if (showRecipeDemo && demoCookingScope === onboarding.key) {
    const exitDemo = () => {
      setDemoCookingScope(null);
      focusGuide('[data-onboarding-demo-start]');
    };
    return <AppLocale.Provider value={locale}>
      <CookingModeView meal={createExampleRecipe(translateShell)} onClose={exitDemo}
        demo onFinish={() => {
          onboarding.change({ type: 'complete', step: 'recipes' });
          exitDemo();
        }} message={translateShell('onboarding.demo.notice')}/>
    </AppLocale.Provider>;
  }

  if (activeCookingMeal) {
    return <AppLocale.Provider value={locale}>
      <CookingModeView unifiedPortions={data.storageVersion === 2} key={JSON.stringify([cookingScope, activeCookingMeal.id, cookingSelection.draftId])}
        persistence={{ scope: cookingPersistenceScope, id: cookingSelection.draftId }}
        meal={activeCookingMeal} fileUrls={fileUrls} onClose={closeCookingMode}
        initialServings={suggestedCookingYield(activeCookingMeal)} onCancel={cancelCookingMode}
        onFinish={finishCookingMode} completionDisabled={editingDisabled || adjustmentPending || Boolean(cookingDestination)}
        requiresYield={hasCookingYield(activeCookingMeal)}
        requiresFrozen={!data.cooks.some(cook => cook.mealId === activeCookingMeal.id)}
        message={message}/>
      {cookingDestinationDialog}
    </AppLocale.Provider>;
  }

  return (
    <AppLocale.Provider value={locale}><div className="app">
      <AppStyles />

      <AppHeader
        t={translateShell}
        cloudEnabled={!!supabase}
        cloudReady={cloudReady}
        cloudLoading={cloudLoading}
        realtimeConfirmed={realtimeConfirmed}
        offlineReady={offlineReady}
        cacheWarning={cacheWarning}
        mutationBusy={mutationBusy}
        planBusy={planBusy}
        mealBusy={mealBusy}
        adjustmentPending={adjustmentPending}
        outboxStarting={outboxStarting}
        outboxOutcome={outboxEnabled ? outboxCycleRef.current?.cycle?.outcome : undefined}
        household={household} signedIn={!!session}
        busy={busy || receiptOpen || Boolean(cookingCompletion || cookingDestination)} logout={logout}
      />

      {supabase && !household && session && membershipStatus === 'none' && (
        <HouseholdSetup
          houseName={houseName} setHouseName={setHouseName}
          joinCode={joinCode} setJoinCode={setJoinCode}
          createHome={createHome} joinHome={joinHome}
          busy={busy} message={message}
        />
      )}

      {supabase && !household && session && membershipStatus !== 'none' && (
        <section className="setup card">
          {membershipStatus === 'checking'
            ? <p role="status">{translateShell('onboarding.setup.checking')}</p>
            : <><p role="status">{translateShell('onboarding.setup.unavailable')}</p>
              <button type="button" className="secondary" disabled={busy} onClick={retryMembership}>
                {translateShell('onboarding.setup.retry')}
              </button></>}
        </section>
      )}

      <AppNavigation
        t={translateShell}
        tab={tab}
        disabled={navigationDisabled}
        onNavigate={navigateTo}
      />

      <main inert={receiptOpen}>
        <AppNotices
          t={translateShell}
          message={message} pickerDay={pickerDay} cookPicker={cookPicker}
          cacheWarning={cacheWarning} cloudEnabled={!!supabase} offlineReady={offlineReady}
          household={household} cloudReady={cloudReady}
          realtimeConfirmed={realtimeConfirmed}
          cloudLoading={cloudLoading} busy={busy}
          mutationBusy={mutationBusy} adjustmentPending={adjustmentPending}
          planBusy={planBusy} mealBusy={mealBusy}
          reloadCloud={() => loadCloud(household.id, activeUserRef.current)}
          retryInventoryAdjustment={retryInventoryAdjustment} outboxReviewAvailable={outboxEnabled && !(pendingAdjustmentRef.current?.draft && !pendingAdjustmentRef.current.accepted)}
        />
        {outboxEnabled && household && session?.user?.id && (!privateTransportTestEnabled || cloudReady || offlineReady) && (
          <OutboxReview
            panelId="sync-recovery-panel"
            key={session.user.id + ':' + household.id + ':' + (privateMembershipId ?? '')}
            read={coordinator.readReviewRecords}
            readQuarantined={coordinator.readQuarantinedCount}
            retry={retryInventoryAdjustment}
            discard={coordinator.discardConflict}
            version={outboxWakeVersion}
            disabled={mutationBusy || planBusy || mealBusy || busy}
          />
        )}

        {showGuideContext && <OnboardingContext guide={onboarding} disabled={guideDisabled}
          hasStock={data.stock.length > 0} canAddStock={locations.length > 0}
          onComplete={() => resolveGuideStep('complete', onboarding.step)}
          onSkip={() => resolveGuideStep('skip', onboarding.step)} onBack={backToGuide}/>}

        {/* ÃœBERSICHT */}
        {tab === 'home' && (
          <DashboardView
            onboarding={<OnboardingGuide guide={onboarding} offer={guideOffer} disabled={guideDisabled}
              onStart={() => openGuide()} onDismiss={dismissGuide}
              onOpen={openGuideStep} onSkip={step => resolveGuideStep('skip', step)}/>}
            onNavigate={navigateTo} navigationDisabled={navigationDisabled}
            editingDisabled={editingDisabled}
            quickActionsDisabled={dashboardActionsDisabled}
            stockCount={data.stock.length} totalStockUnits={totalStockUnits} lowCount={lowCount}
            totalPortions={totalPortions} availableMealCount={preparedFreezerMeals.filter(m => m.portions > 0).length} mealCount={preparedFreezerMeals.length}
            catalogCount={trackedOffers.length} shopping={shoppingItems.map(x => ({ ...x, done: isShoppingCompleted(x) }))} expiring={expiring}
            days={days} todayDate={todayStr} planByDate={planByDate} meals={data.freezerMeals} recipeCostContext={recipeCostContext}
            fileUrls={fileUrls} fillPlan={fillPlan} setPickerDay={day => { planningTriggerRef.current = document.activeElement; setPickerDay(day); }}
            reservationsOnly={data.storageVersion === 2}
            removePlan={date => removePlan(date, undefined, planByDate[date])} stock={displayStock} cookBySlot={cookBySlot} resolveIngredientStock={ing => resolveStock(resolvedStock, ing)}
            needs={needs} editRecipeIngredients={editRecipeIngredients} cookDone={openPlannedCookingCompletion}
            onAssignRecipeStock={recipeStockAssignmentEnabled ? saveRecipeStockAssignment : undefined} freezerLocations={data.freezerLayouts ?? []}
            setCookPicker={slot => { planningTriggerRef.current = document.activeElement; setCookPicker(slot); }} removeCook={removeCook}
            addMissingRecipeIngredients={addMissingRecipeIngredients}
            trackRecipeShopping={data.storageVersion === 2 ? slot => addMissingRecipeIngredients([], [slot]) : undefined}
            onStartCooking={openCookingMode} cookingModeDisabled={dashboardActionsDisabled || !cookingScope}
          />
        )}

        {tab === 'notifications' && <NotificationCenter key={settingsKey}
          center={center} onNavigate={openNotification} actionsDisabled={navigationDisabled || editingDisabled}
          isRestockListed={product => hasRestockShoppingItem(shoppingItems, product)}
          onAddRestock={supabase && cloudReady ? (product, rule) => runInventoryWorkflow(
            data.storageVersion === 2 ? 'add_normalized_restock_shopping_item' : 'add_restock_shopping_item',
            { stockId: product.id, revision: rule.revision },
            () => setMessage(translateShell('inventory.consumption.addedToShopping'))
          ) : undefined}/>}

        {tab === 'settings' && (
          <>
            <HouseholdSettings
              key={settingsKey}
              cloudEnabled={!!supabase} signedIn={!!session}
              household={household} disabled={navigationDisabled || (scopedSettingsEnabled && !settingsMembership)} client={settingsClient}
            />
            {supabase && session?.user?.email && <AccountEmailSettings
              key={session.user.id} currentEmail={session.user.email} disabled={navigationDisabled || busy}
              onRequestChange={requestEmailChange}/>}
            {supabase && session?.user?.id && accountProfileExportEnabled(import.meta.env.VITE_ACCOUNT_PROFILE_EXPORT) &&
              <AccountProfileExport key={session.user.id} client={supabase} disabled={navigationDisabled || busy}
                getSessionScope={() => {
                  const userId = session.user.id;
                  const epoch = sessionEpochRef.current;
                  return { userId, isCurrent: () => isCurrentSession(userId, epoch) };
                }}/>}
          </>
        )}

        {tab === 'settings' && <OnboardingSettings guide={onboarding} disabled={guideDisabled}
          onOpen={() => openGuide()} onRestart={() => openGuide(true)}/>}
        {tab === 'recipes' && (
          <RecipesView key={JSON.stringify([session?.user?.id ?? 'local', household?.id ?? 'local', sessionVersion])}
            data={data} stock={displayStock} fileUrls={fileUrls} recipeCostContext={recipeCostContext}
            onAssignRecipeStock={recipeStockAssignmentEnabled ? saveRecipeStockAssignment : undefined}
            onIgnoreRecipeCost={recipeStockAssignmentEnabled && data.storageVersion === 2 ? saveRecipeCostExclusion : undefined}
            onSaveProductPrice={data.storageVersion===2 && outboxEnabled && recipeCostContext && cloudReady ? saveContextualProductPrice : undefined}
            offers={data.storageVersion === 2 ? projectNormalizedOffers(catalogView, normalizedOfferRead.pricing) : offersForDisplay} day={todayStr} onAddRecommendedShortages={addRecommendedShortages}
            selectedId={selectedRecipeId} onSelect={setSelectedRecipeId}
            example={showRecipeDemo ? <OnboardingRecipeDemo disabled={guideDisabled}
              onStart={() => setDemoCookingScope(onboarding.key)}/> : null}
            onCreate={async form => {
              setMessage('');
              const id = await createRecipe(form);
              if (id) setMessage(translateShell('recipes.library.saved'));
              return id;
            }}
            saveNotice={message} onReviewSync={outboxEnabled && adjustmentPending && !(pendingAdjustmentRef.current?.draft && !pendingAdjustmentRef.current.accepted) ? () => {
              const panel=document.getElementById('sync-recovery-panel');
              panel?.scrollIntoView?.({block:'start'}); panel?.focus({preventScroll:true});
            } : undefined} onSave={(original,form)=>{setMessage(''); return saveLibraryRecipe(original,form);}} onDelete={deleteLibraryRecipe}
            onStartCooking={openCookingMode}
            onSetCook={(slot, id, onSaved) => setCook(slot, id, () => {
              setMessage(translateShell('recipes.library.planned'));
              onSaved?.();
            })}
            connected={Boolean(supabase && household)}
            mutable={!supabase || Boolean(household && (data.storageVersion !== 2 || outboxEnabled))}
            canDelete={!supabase || (data.storageVersion === 2 && outboxEnabled)}
            disabled={editingDisabled || adjustmentPending}
            cookingDisabled={dashboardActionsDisabled || !cookingScope}
            structured={isStructuredRecipeEditingEnabled(Boolean(supabase), import.meta.env.VITE_STRUCTURED_RECIPE_EDITING)}
          />
        )}

        <fieldset disabled={editingDisabled} hidden={tab === 'home' || tab === 'settings'} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>

        {/* VORRAT */}
        {tab === 'stock' && (
          <InventoryView
            key={settingsKey}
            initialProductView={onboarding.step === 'kitchen' ? 'kitchen' : 'products'}
            onManualFormOpened={onboarding.step === 'firstProduct' ? () => focusGuide('[data-onboarding-product-name]') : undefined}
            stockView={stockView} viewControl={viewSwitch(stockView, setStockView, stockLogAll.length)}
            renderDesktopViewControl={(view, setView) => <InventoryViewSwitch view={view} setView={next => {
              setView(next);
              if (next !== 'kitchen') setSearch('');
            }} logCount={stockLogAll.length} resetSearch={false} showKitchen/>}
            setStockView={setStockView}
            onScan={locationId => {
              const eligible = data.storageVersion === 2 ? pantryBarcodeLocations(locations) : locations;
              setScanLocationId(previous => effectiveLocationId(locationId ?? previous, eligible));
              setScanTarget('stock');
            }} showStockForm={showStockForm} setShowStockForm={setShowStockForm}
            effectiveScanLocationId={data.storageVersion === 2 ? scanLocationId : effectiveScanLocationId} setScanLocationId={setScanLocationId} locations={locations}
            scanned={scanned} saveScanned={saveScanned} scanQty={scanQty} setScanQty={setScanQty} setScanned={setScanned}
            stockForm={stockForm} setStockForm={setStockForm} addStock={addStock}
            existingPantryStock={supabase && data.storageVersion === 2 ? {
              products: data.products.filter(product => product.stockUnit), catalogProducts: data.products, stock: data.stock,
              locations: locations.filter(location => data.locations.some(raw => raw.id === location.id &&
                raw.customName?.trim().toLowerCase() !== 'gefrierschrank')),
              save: (payload, close) => runInventoryWorkflow('create_existing_normalized_stock', payload, () => {
                close();
                setMessage(translateShell('inventory.existing.saved'));
                onboarding.change({ type: 'complete', step: 'firstProduct' });
              })
            } : undefined}
            freezerLayouts={data.storageVersion === 2 ? [] : data.freezerLayouts}
            normalizedFreezerLayouts={data.storageVersion === 2 ? data.freezerLayouts : []}
            pantryTransfer={supabase && data.storageVersion === 2 ? {
              observe: stockId => observePantryTransfer(data, stockId),
              move: request => runInventoryWorkflow('move_normalized_pantry_stock', request,
                () => setMessage(translateShell('inventory.relocation.saved')))
            } : undefined}
            onMoveStockToFreezer={data.storageVersion === 2 ? request =>
              runInventoryWorkflow('move_normalized_stock_to_freezer', request,
                () => setMessage(translateShell('inventory.transfer.saved'))) : undefined}
            stockCount={data.stock.length} search={search} searchBox={searchBox} addCategory={addCategory}
            stockGroups={stockGroups} deleteCategory={deleteCategory} renameLocation={renameLocation}
            productDetail={{ products: allProjectedOffers, priceHistory, priceHistoryDate: todayStr,
              busy: editingDisabled || mutationBusy || adjustmentPending,
              renderProductEditor: data.storageVersion === 2 && outboxEnabled && cloudReady ? (product,options) => product.normalizedProduct &&
                <FullProductEditor key={product.id} product={product} {...options} categories={data.categories}
                  retailers={data.retailers} disabled={!normalizedOfferRead.ready || editingDisabled || mutationBusy || adjustmentPending}
                  onSave={saveFullProduct} t={translateShell} formats={formats}/> : undefined }}
            isEditing={id => isEditing('stock', id)}
            normalizedStockEdit={editing?.observed ? { ...editing.observed, packUnit: editing.observed.packUnit === 'pieces' ? 'Stk' : editing.observed.packUnit } : undefined}
            cancelEdit={cancelEdit} saveStock={saveStock} consumeStock={consumeStock}
            startEdit={id => startEdit('stock', id)} deleteStock={deleteStock} stockLog={stockLog}
            kitchenLayout={data.kitchenLayouts?.[0]} onSaveKitchenLayout={saveKitchenLayout}
            autoKitchenLocations={!supabase || data.storageVersion === 2}
            isRestockListed={product => hasRestockShoppingItem(shoppingItems, product)}
            onAddRestock={(product, rule) => runInventoryWorkflow(
              data.storageVersion === 2 ? 'add_normalized_restock_shopping_item' : 'add_restock_shopping_item',
              { stockId: product.id, revision: rule.revision },
              () => setMessage(translateShell('inventory.consumption.addedToShopping'))
            )}
            consumptionConnection={supabase && household?.id ? {
              client: settingsClient, householdId: household.id, inventoryVersion: data.stock,
              available: cloudReady && !adjustmentPending && !mutationBusy && !editingDisabled
            } : undefined}
          />
        )}

        {/* GEFRIERSCHRANK */}
        {tab === 'freezer' && (
          <FreezerView unifiedPortions={data.storageVersion === 2}
            onOpenRecipe={navigationDisabled ? undefined : id => {
              setSelectedRecipeId(id);
              navigateTo('recipes');
            }}
            totalPortions={totalPortions} freezerView={freezerView} viewControl={viewSwitch(freezerView, setFreezerView, freezerLogAll.length, true, true)}
            layouts={data.freezerLayouts} updateLayouts={update} setMessage={setMessage}
            onMutateLayout={data.storageVersion === 2 ? (payload, onSaved) =>
              runInventoryWorkflow('mutate_normalized_freezer_layout', payload, onSaved) : undefined}
            onMoveLayoutMeal={moveMeal} onTransferPortions={transferPortions}
            showMealForm={showMealForm} setShowMealForm={setShowMealForm} addMeal={addMeal}
            mealForm={mealForm} setMealForm={setMealForm} mealFileKey={mealFileKey}
            setMealPhotoFile={setMealPhotoFile} setMealPdfFile={setMealPdfFile} stock={data.stock} stockForFreezerPlan={resolvedStock}
            mealIngredients={mealIngredients} setMealIngredients={setMealIngredients} mealPhotoPreview={mealPhotoPreview}
            setMealFileKey={setMealFileKey} mealBusy={mealBusy} meals={data.freezerMeals}
            searchBox={searchBox} searchQuery={search} mealStatus={mealStatus} setMealStatus={setMealStatus}
            mealCat={mealCat} setMealCat={setMealCat} mealSort={mealSort}
            setMealSort={setMealSort} mealsView={mealsView} isEditing={id => isEditing('meal', id)}
            cancelEdit={cancelEdit} saveMeal={saveMeal} editPhotoFile={editPhotoFile}
            setEditPhotoFile={setEditPhotoFile} editPhotoRemove={editPhotoRemove} setEditPhotoRemove={setEditPhotoRemove}
            editPdfFile={editPdfFile} setEditPdfFile={setEditPdfFile} editPdfRemove={editPdfRemove}
            setEditPdfRemove={setEditPdfRemove} editIngredients={editIngredients} setEditIngredients={setEditIngredients}
            fileUrls={fileUrls} openRecipes={openRecipes} setOpenRecipes={setOpenRecipes}
            plannedByMeal={plannedByMeal} recookMeal={openRecookingCompletion} takeMeal={takeMeal}
            addMealPortion={addMealPortion} allowManualAddToEmpty={data.storageVersion === 2} startEdit={id => startEdit('meal', id)} deleteMeal={deleteMeal}
            freezerLog={freezerLog}
            onStartCooking={openCookingMode} cookingModeDisabled={dashboardActionsDisabled || !cookingScope}
            structuredRecipeEditing={isStructuredRecipeEditingEnabled(Boolean(supabase), import.meta.env.VITE_STRUCTURED_RECIPE_EDITING)}
            canEditFreezerType={data.storageVersion !== 2}
          />
        )}

        {/* ANGEBOTE */}
        {tab === 'offers' && (
          <OffersView
            key={supabase ? (session?.user?.id ?? 'none') + ':' + (household?.id ?? 'none') : 'local'}
            initialSelectedId={notificationTarget?.destination === 'offers' ? notificationTarget.entityId : undefined}
            initialPromotionId={notificationTarget?.destination === 'offers' ? notificationTarget.promotionId : undefined}
            catalogForm={catalogForm} setCatalogForm={setCatalogForm} locations={displayLocations}
            addCatalog={addCatalog} onScan={() => setScanTarget('catalog')}
            catalogCount={trackedOffers.length} searchBox={searchBox} catalogView={offersForDisplay} untrackedProducts={untrackedOffers}
            isEditing={id => isEditing('catalog', id)}
            cancelEdit={cancelEdit} saveCatalog={saveCatalog}
            renderFullEditor={data.storageVersion===2 && outboxEnabled && cloudReady ? (product,options)=>
              <FullProductEditor key={product.id} product={product} {...options}
                locations={displayLocations} categories={data.categories} retailers={data.retailers}
                disabled={!normalizedOfferRead.ready||editingDisabled||mutationBusy||adjustmentPending}
                onSave={saveFullProduct} t={translateShell} formats={formats}/> : undefined}
            shopsOf={shopsOf} lastPrice={lastPrice} offerStock={getOfferStock} addToStock={addToStock}
            openHistory={openHistory} setOpenHistory={setOpenHistory}
            startEdit={id => data.storageVersion === 2
              ? startNormalizedCatalogEdit(allProjectedOffers.find(product => product.id === id)) : startEdit('catalog', id)}
            normalizedData={data.storageVersion === 2 ? data : undefined}
            normalizedOffersReady={data.storageVersion !== 2 || normalizedOfferRead.ready}
            priceHistory={priceHistory} priceHistoryDate={todayStr} productStock={displayStock} productFreezerLayouts={data.freezerLayouts}
            flyerConfirmedData={priceHistory ? confirmedPromotionData : null}
            packageCorrection={data.storageVersion === 2 && cloudReady && expenseVoids.confirmed &&
              confirmedData?.householdId === household?.id ? {
                data: confirmedData, voided: expenseVoids.ids, today: todayStr,
                busy: editingDisabled || navigationDisabled || adjustmentPending,
                onSubmit: payload => runInventoryWorkflow('correct_normalized_purchase_packages', payload)
              } : undefined}
            promotions={data.storageVersion === 2 ? {
              connection: { ...promotionRead, ready: Boolean(promotionRead.ready && confirmedPromotionData) },
              rows: currentPromotions, products: promotionProducts, today: promotionToday,
              busy: editingDisabled || navigationDisabled || adjustmentPending,
              onAdd: payload => runInventoryWorkflow('add_promotion_to_shopping', payload)
            } : undefined}
            onNormalizedPurchase={data.storageVersion === 2 && cloudReady ? coordinator.registerNormalizedPurchase : undefined}
            deleteCatalog={deleteCatalog}
            verdictFor={verdictFor} offerPrice={offerPrice} setOfferPrice={setOfferPrice}
            savePrice={savePrice} buyProduct={buyProduct} deletePrice={deletePrice}
          />
        )}

        {/* AUSGABEN */}
        {tab === 'spending' && (
          <SpendingView
            normalizedData={data.storageVersion === 2 ? data : undefined}
            retailers={data.retailers ?? []}
            onNormalizedPurchase={data.storageVersion === 2 && cloudReady ? coordinator.registerNormalizedPurchase : undefined}
            onScanReceipt={openReceipt} receiptDisabled={!canOpenReceipt}
            viewMode={spendingMode} onViewModeChange={setSpendingMode} spendMonth={spendMonth} setSpendMonth={setSpendMonth}
            spendTotal={spendTotal} saveTotal={saveTotal} monthPurchases={monthPurchases} purchases={effectivePurchases}
            last6={last6} maxMonth={maxMonth} legendShops={legendShops} spendByShop={spendByShop}
            purchaseForm={purchaseForm} setPurchaseForm={setPurchaseForm}
            addPurchaseFree={addPurchaseFree}
            deletePurchase={deletePurchase}
            voidedExpenses={expenseVoids.ids}
            confirmedSpendingData={cloudReady && confirmedData?.storageVersion === 2 &&
              confirmedData.householdId === household?.id ? confirmedData : null}
            budgetClient={cloudReady ? settingsClient : null} budgetScope={session?.user?.id && household?.id ? settingsKey : null}
            expensesConfirmed={expenseVoids.confirmed}
            priceHistory={priceHistory} recipeCostContext={recipeCostContext}
            forecastData={forecastData} forecastContext={forecastContext} forecastItems={forecastItems}
            forecastPurchases={forecastPurchases} onNavigateShopping={() => navigateTo('shopping')}
            onVoidExpense={data.storageVersion === 2 && expenseVoids.confirmed && cloudReady ? request =>
              runInventoryWorkflow('void_normalized_expense', request, () => expenseVoids.retry()) : undefined}
          />
        )}

        {/* EINKAUFSLISTE */}
        {tab === 'shopping' && (
          <ShoppingView
            key={supabase ? session?.user?.id + ":" + household?.id : "local"}
            physicalShortages={unlistedRecipeShortages(data)}
            onScanReceipt={openReceipt} receiptDisabled={!canOpenReceipt}
            items={shoppingItems} shoppingName={shoppingName} setShoppingName={setShoppingName}
            mutationBusy={mutationBusy} addShopping={addShopping} doneCount={doneCount}
            clearDone={clearDone} isEditing={id => isEditing('shopping', id)}
            cancelEdit={cancelEdit} saveShopping={saveShopping}
            toggleShopping={toggleShopping} changeQty={changeQty}
            registerReviewedShoppingPurchase={registerReviewedShoppingPurchase}
            stock={displayStock} locations={displayLocations} purchaseData={data}
            forecastData={forecastData} forecastContext={forecastContext} forecastItems={forecastItems}
            forecastPurchases={forecastPurchases} onNavigateSpending={() => { if (navigateTo('spending')) setSpendingMode('analysis'); }}
            optimizerContext={data.storageVersion === 2 && supabase && household?.id ? {
              client: supabase, householdId: household.id, userId: session?.user?.id, enabled: cloudReady,
              pricing: normalizedOfferRead.pricing, pricingReady: normalizedOfferRead.ready,
              confirmedData: cloudReady && confirmedData?.householdId === household?.id ? confirmedData : null,
              voided: expenseVoids.ids, voidsReady: expenseVoids.confirmed,
              onApply: (payload, onSuccess) => runInventoryWorkflow('set_normalized_shopping_recommendations', payload, onSuccess)
            } : undefined}
            reviewDisabled={editingDisabled || adjustmentPending || (!!supabase && (!cloudReady || navigator.onLine === false))}
            startEdit={id => startEdit('shopping', id)}
            deleteItem={deleteItem}
            dismissedItems={shoppingProjection.shopping.filter(isShoppingDismissal)}
            restoreItem={restoreItem}
          />
        )}

        </fieldset>
      </main>

      <AppFooter
        t={translateShell}
        cloudEnabled={!!supabase}
        household={household} resetDemo={resetDemo} disabled={receiptOpen || Boolean(cookingCompletion || cookingDestination)}
      />

      {receiptOpen && (!supabase || household) && (
        <ReceiptScanSession
          key={supabase ? session.user.id + ':' + household.id : 'local'}
          draftScope={globalThis.indexedDB ? receiptScope : null}
          catalog={data.storageVersion === 2 ? data.products : data.catalog} locations={displayLocations} purchases={data.purchases} purchaseData={data}
          onNormalizedPurchase={data.storageVersion === 2 ? coordinator.registerNormalizedPurchase : undefined}
          onConfirm={supabase && data.storageVersion !== 2 ? (payload, operationId, onSaved) =>
            runInventoryWorkflow('register_reviewed_receipt_purchase', payload, onSaved, [], operationId) : undefined}
          canConfirm={Boolean(supabase && cloudReady && !editingDisabled && !adjustmentPending)}
          pending={adjustmentPending} busy={mutationBusy || busy} message={message}
          onRetry={outboxEnabled ? undefined : retryInventoryAdjustment}
          syncControls={outboxEnabled && adjustmentPending ? onDiscarded => (
            <OutboxReview
              read={coordinator.readReviewRecords} retry={retryInventoryAdjustment}
              discard={async reviewed => {
                const discarded = await coordinator.discardConflict(reviewed);
                if (discarded) onDiscarded();
                return discarded;
              }} version={outboxWakeVersion}
              disabled={mutationBusy || planBusy || mealBusy || busy}
            />
          ) : null}
          onClose={() => setReceiptOpen(false)}
        />
      )}

      {cookingCompletion && cookingCompletion.scope === cookingScope && (
        <CookingCompletionDialog unifiedPortions={data.storageVersion === 2} mealName={cookingCompletion.mealName} servings={cookingCompletion.servings}
          requiresYield={cookingCompletion.requiresYield} requiresFrozen={!cookingCompletion.cook}
          disabled={editingDisabled || adjustmentPending} onClose={closeDirectCookingCompletion}
          onConfirm={confirmDirectCookingCompletion}/>
      )}
      {cookingDestinationDialog}

      {pickerDay && (
        <PlanPicker unifiedPortions={data.storageVersion === 2}
          key={pickerDay}
          day={pickerDay}
          current={planByDate[pickerDay]}
          todayDate={todayStr}
          occupiedDates={Object.keys(planByDate)}
          saving={mutationBusy || planBusy}
          message={message}
          meals={preparedFreezerMeals}
          availableOf={m => m.portions - reservedFor(m.id, pickerDay)}
          fileUrls={fileUrls}
          expiring={expiring}
          onSave={(mealId, p, date, isNew, original) => savePlan(date, mealId, p, () => setPickerDay(null), isNew, original)}
          onRemove={original => removePlan(pickerDay, () => setPickerDay(null), original)}
          getReturnFocus={() => planningTriggerRef.current}
          onClose={() => setPickerDay(null)}
        />
      )}

      {cookPicker && (
        <CookPicker
          key={cookPicker}
          slot={cookPicker}
          current={cookBySlot[cookPicker]}
          message={message}
          saving={mutationBusy || planBusy || mealBusy}
          meals={preparedFreezerMeals}
          stock={displayStock}
          storageVersion={data.storageVersion}
          fileUrls={fileUrls}
          onPick={id => setCook(cookPicker, id, () => setCookPicker(null))}
          onCreate={createRecipe}
          structuredRecipeEditing={isStructuredRecipeEditingEnabled(Boolean(supabase), import.meta.env.VITE_STRUCTURED_RECIPE_EDITING)}
          getReturnFocus={() => planningTriggerRef.current}
          onClose={() => setCookPicker(null)}
        />
      )}

      {scanTarget && (
        <BarcodeScanner
          onDetect={handleScan}
          onClose={() => {
            // Scanner abgebrochen -> Formular zum manuellen Eintragen anbieten
            if (scanTarget === 'stock') {
              setStockForm(f => ({ ...f, locationId: effectiveScanLocationId }));
              setShowStockForm(true);
            }
            setScanTarget(null);
          }}
        />
      )}

    </div></AppLocale.Provider>
  );
}

export default App;
