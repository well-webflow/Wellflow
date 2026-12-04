import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  LoadedWaterfall,
  WaterfallCategory,
  WaterfallConfig,
  WaterfallContentType,
  WaterfallState,
} from '../waterfall';
import { getAttribute, getAttributes, removeAttribute, setAttribute } from '../../../utils/webflowHelpers';
import { createWaterfallElement, describeInvalidParent, syncWaterfallNameClass } from '../lib/waterfallElements';
import { findWaterfallSetting } from '../lib/waterfallHelpers';
import { defaultWaterfallConfig } from '../lib/waterfallConfig';
import { getBaseAttr, getBreakpointAttr } from '../../../utils/attributes';
import { ATTR_WATERFALL } from 'well-waterfall/attributes';
import { Breakpoints } from '../../../utils/breakpoints';
import { deepCloneWithFunctions } from '../utils/categoryParser';
import { useWebflow } from '../../../context/webflowContext';

/**
 * Populate instanceNames for all settings with type 'instance'
 */
function populateInstanceNames(config: WaterfallConfig, instanceNames: string[]): WaterfallConfig {
  return config.map((category) => ({
    ...category,
    items: category.items?.map((item) =>
      item.type === 'instance'
        ? { ...item, instanceNames }
        : { ...item, breakpoints: item.breakpoints ? { ...item.breakpoints } : undefined }
    ),
    groups: category.groups?.map((group) => ({
      ...group,
      items: group.items?.map((item) =>
        item.type === 'instance'
          ? { ...item, instanceNames }
          : { ...item, breakpoints: item.breakpoints ? { ...item.breakpoints } : undefined }
      ),
    })),
  }));
}

export function useWaterfallLogic(): WaterfallState {
  const [waterfalls, setWaterfalls] = useState<AnyElement[]>([]);
  const [waterfallNames, setWaterfallNames] = useState<string[]>([]);
  const [waterfallConfig, _setWaterfallConfig] = useState<WaterfallConfig | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [contentType, setContentType] = useState<WaterfallContentType>('static');
  const [loadedWaterfall, setLoadedWaterfall] = useState<LoadedWaterfall | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [lastPopulatedNames, setLastPopulatedNames] = useState<string[]>([]);
  const [activeBreakpoint, setActiveBreakpoint] = useState<Breakpoints | null>(null);

  // Wrapper to use the actual setter
  const setWaterfallConfig = (
    config: WaterfallConfig | null | ((prev: WaterfallConfig | null) => WaterfallConfig | null)
  ) => {
    _setWaterfallConfig(config);
  };

  const navigate = useNavigate();
  const { isAuthorized, isCodeInstalled, elementSelected } = useWebflow();

  // Update instance names in config whenever waterfallNames changes
  useEffect(() => {
    if (waterfallConfig && JSON.stringify(waterfallNames) !== JSON.stringify(lastPopulatedNames)) {
      setWaterfallConfig((currentConfig) => {
        if (!currentConfig) return currentConfig;
        return populateInstanceNames(currentConfig, waterfallNames);
      });
      setLastPopulatedNames(waterfallNames);
    }
  }, [waterfallNames]);

  async function searchForWaterfalls() {
    const els = await webflow.getAllElements();
    const waterfalls: AnyElement[] = [];
    const names: string[] = [];
    await Promise.all(
      els.map(async (el) => {
        const wtf = await getWaterfallName(el);
        if (wtf) {
          waterfalls.push(el);
          names.push(wtf);
        }
      })
    );
    setWaterfalls(waterfalls);
    setWaterfallNames(names);
    return names;
  }

  /**
   * FIND WATERFALL BY NAME
   * @param name The name of the waterfall to find
   * @returns The Webflow AnyElement of the Waterfall, or null if not found
   */
  async function findWaterfallByName(name: string) {
    const els = await webflow.getAllElements();
    for (const el of els) {
      const wtf = await getWaterfallName(el);
      if (wtf === name) return el;
    }
    return null;
  }

  async function getWaterfallName(el: AnyElement) {
    let name;
    if (el.customAttributes) {
      name = await el.getCustomAttribute(ATTR_WATERFALL);
    }
    if (el.type === 'DOM') {
      name = await el.getAttribute(ATTR_WATERFALL);
    }
    if (name) return name;
    else return null;
  }

  /**
   * INIT NEW WATERFALL
   * Initialize a new Waterfall with default settings for editing in New Mode
   */
  async function initNewWaterfall() {
    setIsLoading(true);

    setWaterfallConfig(populateInstanceNames(defaultWaterfallConfig, waterfallNames));
    setLoadedWaterfall({ name: 'New Waterfall', el: null });

    setIsLoading(false);
  }

  /**
   * Whether the element a waterfall was loaded from is still on the canvas.
   *
   * The Designer API has no "element deleted" event — only selection, breakpoint, page and
   * app-mode events — so a deleted slider cannot announce itself. A stale handle still looks
   * like an object and only gives itself away when something is read through it, which either
   * throws or comes back empty. So the check runs at the two moments that matter: when the
   * selection changes, because deleting an element changes it, and when the user saves.
   */
  async function waterfallIsMissing(el: AnyElement): Promise<boolean> {
    try {
      return !(await getAttribute(el, ATTR_WATERFALL));
    } catch {
      return true;
    }
  }

  /**
   * Drops a waterfall that is no longer there and sends the user back to the list.
   *
   * It deliberately does not rebuild the slider. The element was deleted on purpose or by an
   * action the user is about to undo, and a replacement would be an empty slider with none of
   * the content or styling the original had — put back on a page the user may have just
   * cleared. The Designer's own undo restores the real thing, so the message points at it.
   */
  async function handleMissingWaterfall() {
    await unloadWaterfall();
    await webflow.notify({
      type: 'Error',
      message:
        'This Waterfall is no longer on the canvas. Undo in the Designer to bring it back, or choose another one to edit.',
    });
    navigate('/waterfall/select');
  }

  // Deleting an element changes the selection, which is what gets us here. Unloading clears
  // loadedWaterfall, so this cannot re-enter.
  useEffect(() => {
    const el = loadedWaterfall?.el;
    if (!el) return;

    let current = true;

    waterfallIsMissing(el).then((missing) => {
      if (current && missing) handleMissingWaterfall();
    });

    return () => {
      current = false;
    };
  }, [elementSelected, loadedWaterfall?.el]);

  /**
   * CREATE WATERFALL
   * Create a new waterfall with the configured settings
   */
  async function createWaterfall() {
    if (!waterfallConfig) return;

    // Check authorization status
    if (!isAuthorized) {
      webflow.notify({
        type: 'Error',
        message: 'Please authorize your Webflow account before creating a Waterfall.',
      });
      return;
    }

    // Check code installation status
    if (!isCodeInstalled) {
      webflow.notify({
        type: 'Error',
        message: 'Please install the Waterfall code on your site before creating a Waterfall.',
      });
      return;
    }

    // The Create button is disabled for these, but the selection can change between render
    // and click, so the action checks for itself rather than trusting the button.
    const selected = await webflow.getSelectedElement();
    const invalidParent = selected ? await describeInvalidParent(selected) : 'Select an element to create a Waterfall.';
    if (invalidParent) {
      webflow.notify({ type: 'Error', message: invalidParent });
      return;
    }

    setIsLoading(true);
    try {
      const success = await createWaterfallElement(waterfallConfig, contentType, loadedWaterfall?.name || undefined);
      if (!success) {
        webflow.notify({
          type: 'Error',
          message: 'Failed to create Waterfall. Make sure you have an Element selected.',
        });
      } else {
        webflow.notify({ type: 'Success', message: 'Created new Waterfall' });
        const waterfallName = await loadWaterfall();
        navigate(`/waterfall/edit/${waterfallName}`);
      }
    } catch (error) {
      console.error(error);
      webflow.notify({ type: 'Error', message: `Failed to create Waterfall: ${(error as Error).message}` });
    } finally {
      setIsLoading(false);
    }
  }

  /**
   * LOAD WATERFALL
   * @returns The name of the loaded waterfall or undefined if no element selected
   */
  async function loadWaterfall(): Promise<string | null | undefined> {
    setIsLoading(true);
    const el = await webflow.getSelectedElement();
    if (!el) {
      setIsLoading(false);
      return undefined;
    }

    const waterfallName = await getWaterfallName(el);
    setLoadedWaterfall({ name: waterfallName, el });

    // Create a deep copy of the default waterfall props to update
    const updatedProps: WaterfallCategory[] = deepCloneWithFunctions(defaultWaterfallConfig);

    const customAttributes = await getAttributes(el);
    // Iterate through all custom attributes and map them to updatedProps
    customAttributes?.forEach((attr) => {
      // Takes an attribute and breaks apart the breakpoint from the baseAttr
      const { baseAttr, breakpoint } = getBaseAttr(attr.name);

      const item = findWaterfallSetting(updatedProps, baseAttr);
      if (item) {
        if (item.exclusiveAttrs) {
          // The attribute that's present names the option, so 'wtf-loop="true"' reads back as 'loop'
          const option = Object.keys(item.exclusiveAttrs).find((key) => item.exclusiveAttrs![key] === baseAttr);
          if (option && attr.value === 'true') item.value = option;
        } else if (breakpoint) {
          // ✅ Directly assign value in the breakpoints object
          if (item.breakpoints && breakpoint in item.breakpoints) {
            item.breakpoints[breakpoint as keyof typeof item.breakpoints] = attr.value;
          }
        } else {
          // ✅ Update base value if no breakpoint prefix
          item.value = attr.value;
        }
      }
    });

    const names = await searchForWaterfalls();
    setWaterfallConfig(populateInstanceNames(updatedProps, names)); // Update state with transformed data
    setIsLoading(false);
    return waterfallName;
  }

  /**
   * UNLOAD WATERFALL
   * Clear out all waterfall data from state
   */
  async function unloadWaterfall() {
    setWaterfallConfig(null);
    setSelectedCategory(null);
    setLoadedWaterfall(null);
  }

  /**
   * UPDATE WATERFALL
   * @param waterfallSettings The settings to update from
   * @param propAttrName The attribute to update
   * @param newValue The new attribute value
   * @param breakpoint Which breakpoint to apply this to, if applicable
   * @returns null
   */
  async function updateWaterfall(propAttrName: string, newValue: string, breakpoint?: string) {
    if (!waterfallConfig) return;

    const updatedData: WaterfallConfig = waterfallConfig.map((category) => {
      return {
        ...category,
        items: category.items?.map((item) => {
          if (item.attr === propAttrName) {
            if (breakpoint && item.breakpoints) {
              return {
                ...item,
                breakpoints: {
                  ...item.breakpoints,
                  [breakpoint]: newValue,
                },
              };
            }
            return { ...item, value: newValue };
          }
          return item;
        }),
        groups: category.groups?.map((group) => {
          return {
            ...group,
            items: group.items?.map((item) => {
              if (item.attr === propAttrName) {
                if (breakpoint && item.breakpoints) {
                  return {
                    ...item,
                    breakpoints: {
                      ...item.breakpoints,
                      [breakpoint]: newValue,
                    },
                  };
                }
                return { ...item, value: newValue };
              }
              return item;
            }),
          };
        }),
      };
    });

    const configWithInstances = populateInstanceNames(updatedData, waterfallNames);
    setWaterfallConfig(configWithInstances);

    // Update the loaded waterfall name if the waterfall attribute is being updated
    if (propAttrName === ATTR_WATERFALL && loadedWaterfall) {
      setLoadedWaterfall({ ...loadedWaterfall, name: newValue });
    }

    return configWithInstances;
  }

  async function saveWaterfall() {
    const el = loadedWaterfall?.el;
    if (!el) {
      await webflow.notify({ type: 'Error', message: 'No Waterfall is loaded, so there was nothing to save.' });
      return;
    }

    // Both of these used to return silently, so saving against a deleted slider looked exactly
    // like a save that worked.
    if (await waterfallIsMissing(el)) {
      await handleMissingWaterfall();
      return;
    }

    const attr = await getAttributes(el);
    if (!attr) {
      await webflow.notify({
        type: 'Error',
        message: 'Could not read this Waterfall. Nothing was saved. Reload it from the Edit tab and try again.',
      });
      return;
    }

    const allSettings =
      waterfallConfig?.flatMap((category) => [
        ...(category.items ?? []),
        ...(category.groups?.flatMap((g) => g.items) ?? []),
      ]) ?? [];

    try {
      // Save the waterfall name separately (since it's no longer in the config)
      if (loadedWaterfall?.name) {
        // Read the stored name before overwriting it, so a rename can carry the
        // name class on the swiper elements over to the new name
        const storedName = await getAttribute(el, ATTR_WATERFALL);
        await setAttribute(el, ATTR_WATERFALL, loadedWaterfall.name);
        await syncWaterfallNameClass(el, storedName ?? null, loadedWaterfall.name);
      }

      await Promise.all(
        allSettings.map(async (setting) => {
          if (!setting.attr) {
            console.warn(`Skipping invalid setting (missing attr):`, setting);
            return;
          }

          // Mutually-exclusive group: write the attribute the chosen option names, clear the rest
          if (setting.exclusiveAttrs) {
            await Promise.all(
              Object.entries(setting.exclusiveAttrs).map(async ([option, attrName]) =>
                setting.value === option
                  ? setAttribute(el, attrName, 'true')
                  : removeAttribute(el, attrName)
              )
            );
            return;
          }

          const shouldRemove = !setting.value || setting.value === setting.swiperDefault;

          if (shouldRemove) {
            await removeAttribute(el, setting.attr);
          } else {
            await setAttribute(el, setting.attr, setting.value);
          }

          if (setting.breakpoints) {
            await Promise.all(
              Object.entries(setting.breakpoints).map(async ([bp, val]) => {
                const attr = getBreakpointAttr(setting.attr, bp as Breakpoints);
                // val is string | undefined from Partial<Record<Breakpoints, string>>
                if (val !== undefined && val !== '') {
                  await setAttribute(el, attr, val as string);
                } else {
                  await removeAttribute(el, attr);
                }
              })
            );
          }
        })
      );
    } catch (error) {
      console.error(error);
      await webflow.notify({
        type: 'Error',
        message: `${loadedWaterfall?.name ?? 'Waterfall'} could not be saved: ${(error as Error).message}`,
      });
      return;
    }

    // Update the name
    const name = await getAttribute(el, ATTR_WATERFALL);
    if (name) setLoadedWaterfall({ name, el });

    await webflow.notify({
      type: 'Success',
      message: `${name} has been saved!`,
    });

    await searchForWaterfalls();
  }

  return {
    waterfalls,
    waterfallNames,
    waterfallConfig,
    initNewWaterfall,
    setWaterfallConfig,
    selectedCategory,
    setSelectedCategory,
    contentType,
    setContentType,
    loadedWaterfall,
    isLoading,
    setIsLoading,
    createWaterfall,
    loadWaterfall,
    unloadWaterfall,
    updateWaterfall,
    saveWaterfall,
    searchForWaterfalls,
    getWaterfallName,
    findWaterfallByName,
    activeBreakpoint,
    setActiveBreakpoint,
  };
}
