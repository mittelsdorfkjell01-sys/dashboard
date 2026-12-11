import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { validateHeroFile } from "../components/ImageUpload";
import { IMAGE_ACCEPT, ImageConversionError, normalizeImageFile } from "../lib/imageNormalize";
import ImageFocalEditor from "../components/ImageFocalEditor";
import SpotOpsPanel from "../components/SpotOpsPanel";
import SpotMapEditor, { type MapView } from "../components/SpotMapEditor";
import DuplicateWarningDialog from "../components/admin/DuplicateWarningDialog";
import DeleteConfirmDialog from "../components/admin/DeleteConfirmDialog";
import SpotCommentsPanel from "../components/admin/SpotCommentsPanel";
import CollapsibleSection from "../components/admin/CollapsibleSection";
import FormNavBar from "../components/admin/FormNavBar";
import { useDesktopViewport } from "../lib/useAutoHideHeader";
import { ErrorBanner } from "../components/AsyncStates";
import { useAdminRegions } from "../lib/hooks";
import {
  createSpot,
  deleteSpot,
  getAdminSpot,
  getReadiness,
  setHeroAttribution,
  setSpotImageFocal,
  setSpotImageFocalMobile,
  setSpotImageRotation,
  setSpotImageGeoVerified,
  updateSpot,
  uploadHeroImage,
  ApiError,
  type FacilityKind,
  type ImageRecord,
  type Readiness,
  type SpotCreateBody,
  type SpotUpdateBody,
  type SpotRead,
  type EditorialClassification,
} from "../lib/api";
import {
  FACILITY_KINDS,
  BOTTOM_TYPES,
  LEVELS,
  MODEL_PREF_OPTIONS,
  SPORTS,
  STYLES,
  WATER_CHARACTERS,
  WATER_TYPES,
  WIND_DIRECTIONS,
  facilityLabel,
  bottomTypeLabel,
  normalizeBottomTypes,
  gapAnchor,
  gapLabel,
  levelLabel,
  sportLabel,
  styleLabel,
  waterCharacterLabel,
  waterTypeLabel,
  windDirectionLabel,
} from "../lib/labels";
import { Chip, Field, fieldClass as inputCls } from "../components/ui";
import { PageHeader, Button } from "../components/admin/ui";
import AdminBackButton, {
  useAdminBackNavigation,
} from "../components/admin/AdminBackButton";
import UnsavedChangesDialog from "../components/admin/UnsavedChangesDialog";
import MediaPicker from "../components/admin/MediaPicker";
import GalleryManager from "../components/admin/GalleryManager";
import type { MediaRole } from "../lib/mediaPicker";
import { type AdminNavigationState } from "../lib/adminNavigation";
import {
  stableFormValue,
  useUnsavedChangesGuard,
} from "../lib/useUnsavedChangesGuard";
import {
  parseDuplicateConflict,
  type DuplicateConflict,
} from "../lib/duplicateConflicts";
import { useAdminRealtimeRefresh } from "../context/AdminRealtimeContext";
import { spotPath } from "../lib/spotRoutes";

type Availability = "yes" | "no" | "unknown";

const synchronizeWavekiteStyle = (sports: string[], styles: string[]) => {
  const next = styles.filter((style) => style !== "wavekite");
  if (sports.includes("kitesurf") && sports.includes("surf")) next.push("wavekite");
  return next;
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

// --- page ------------------------------------------------------------------

export default function AdminSpotForm() {
  const { id } = useParams(); // present => edit mode
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const back = useAdminBackNavigation({
    fallbackTo: "/admin/spots",
    fallbackLabel: "Spots",
  });
  const { blocker, markDirty, markClean, setDirty } = useUnsavedChangesGuard();
  const { data: regions, loading: regionsLoading } = useAdminRegions();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [regionId, setRegionId] = useState("");
  const [description, setDescription] = useState("");
  const [safetyNotice, setSafetyNotice] = useState("");
  const [descriptionEn, setDescriptionEn] = useState("");
  const [safetyNoticeEn, setSafetyNoticeEn] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [mapView, setMapView] = useState<MapView | null>(null);
  const [sports, setSports] = useState<string[]>([]);
  const [level, setLevel] = useState<string[]>([]);
  const [waterCharacter, setWaterCharacter] = useState<string[]>([]);
  const [styles, setStyles] = useState<string[]>([]);
  const [facing, setFacing] = useState("");
  const [editorialClassification, setEditorialClassification] = useState<EditorialClassification | "">("");
  const [beginnerOffshoreOk, setBeginnerOffshoreOk] = useState(false);
  const [waterType, setWaterType] = useState<string[]>([]);
  const [bottomType, setBottomType] = useState<string[]>([]);
  const [bestWindDirections, setBestWindDirections] = useState<string[]>([]);
  const [tide, setTide] = useState("");
  const [facilities, setFacilities] = useState<
    Record<FacilityKind, { state: Availability; note: string }>
  >(
    () =>
      Object.fromEntries(
        FACILITY_KINDS.map((k) => [k, { state: "unknown", note: "" }])
      ) as Record<FacilityKind, { state: Availability; note: string }>
  );
  const [modelPref, setModelPref] = useState("");
  const [heroFile, setHeroFile] = useState<File | null>(null);
  const [heroPreviewUrl, setHeroPreviewUrl] = useState<string | null>(null);
  const heroPreviewUrlRef = useRef<string | null>(null);
  const heroPickGenerationRef = useRef(0);
  const heroInputRef = useRef<HTMLInputElement>(null);
  const [heroUploadError, setHeroUploadError] = useState<string | null>(null);
  const [currentImage, setCurrentImage] = useState<ImageRecord | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const pickHeroFile = (file: File | null) => {
    heroPickGenerationRef.current += 1;
    const previous = heroPreviewUrlRef.current;
    const next = file ? URL.createObjectURL(file) : null;
    heroPreviewUrlRef.current = next;
    setHeroPreviewUrl(next);
    setHeroFile(file);
    if (previous) URL.revokeObjectURL(previous);
  };

  useEffect(() => () => {
    if (heroPreviewUrlRef.current) URL.revokeObjectURL(heroPreviewUrlRef.current);
  }, []);
  const [credit, setCredit] = useState("");
  // Attribution of the *current* hero (edited in place, url + focal preserved).
  const [attrCredit, setAttrCredit] = useState("");
  const [attrLicense, setAttrLicense] = useState("");
  const [attrSource, setAttrSource] = useState("");
  const [attrBusy, setAttrBusy] = useState(false);
  const [attrMsg, setAttrMsg] = useState<string | null>(null);
  // Bumped after a Commons fetch to force GalleryManager to reload — it and
  // the Commons-fetch button write to the same spot_images rows through
  // different endpoints, so a fetch elsewhere must invalidate its cache.
  const [galleryVersion, setGalleryVersion] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const returnAfterSaveRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState<MediaRole | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [loadingExisting, setLoadingExisting] = useState(isEdit);
  // Full server baseline used to build a changed-fields-only PATCH.
  const loadedSpotRef = useRef<SpotRead | null>(null);
  const [duplicateConflict, setDuplicateConflict] = useState<DuplicateConflict | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [mainBaseline, setMainBaseline] = useState<string | null>(null);
  const [captureMainBaseline, setCaptureMainBaseline] = useState(!isEdit);
  const [attributionBaseline, setAttributionBaseline] = useState(
    stableFormValue({ credit: "", license: "", source: "" })
  );

  const onDelete = async () => {
    if (!id) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteSpot(id);
      markClean();
      back.goBack();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Löschen fehlgeschlagen.");
      setPendingDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  const effectiveSlug = slugTouched ? slug : slugify(name);
  const isSurf = sports.includes("surf");
  const mainFormValue = stableFormValue({
    name,
    slug: effectiveSlug,
    regionId,
    description,
    safetyNotice,
    descriptionEn,
    safetyNoticeEn,
    lat,
    lon,
    mapView,
    sports,
    level,
    waterCharacter,
    styles,
    facing,
    editorialClassification,
    beginnerOffshoreOk,
    waterType,
    bottomType,
    bestWindDirections,
    tide,
    facilities,
    modelPref,
    heroFile,
    credit,
  });
  const attributionValue = stableFormValue({
    credit: attrCredit,
    license: attrLicense,
    source: attrSource,
  });
  const mainDirty = !captureMainBaseline && mainBaseline !== null && mainFormValue !== mainBaseline;
  const attributionDirty = attributionValue !== attributionBaseline;

  useEffect(() => {
    if (!captureMainBaseline) return;
    setMainBaseline(mainFormValue);
    setCaptureMainBaseline(false);
  }, [captureMainBaseline, mainFormValue]);

  useEffect(() => {
    setDirty("main", mainDirty);
  }, [mainDirty, setDirty]);

  useEffect(() => {
    setDirty("attribution", attributionDirty);
  }, [attributionDirty, setDirty]);

  const focusGap = (gap: string) => {
    const el = document.getElementById(gapAnchor(gap));
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    if (typeof el.focus === "function") el.focus({ preventScroll: true });
  };

  // Set the current hero + seed its attribution editor fields.
  const seedImage = (img: ImageRecord | null) => {
    setCurrentImage(img);
    setAttrCredit(img?.credit ?? "");
    setAttrLicense(img?.license ?? "");
    setAttrSource(img?.source ?? "");
    setAttributionBaseline(
      stableFormValue({
        credit: img?.credit ?? "",
        license: img?.license ?? "",
        source: img?.source ?? "",
      })
    );
  };

  const saveAttribution = async () => {
    if (!id || !currentImage) return;
    setAttrBusy(true);
    setAttrMsg(null);
    try {
      const spot = await setHeroAttribution(id, {
        credit: attrCredit.trim(),
        license: attrLicense.trim(),
        source: attrSource.trim(),
      });
      seedImage((spot.image as ImageRecord | null) ?? null);
      markClean("attribution");
      setAttrMsg("Attribution gespeichert.");
      setTimeout(() => setAttrMsg(null), 2500);
    } catch (e) {
      setError(
        e instanceof ApiError ? e.message : "Attribution speichern fehlgeschlagen."
      );
    } finally {
      setAttrBusy(false);
    }
  };

  // Populate every field from a freshly-loaded spot. Also captures the
  // `updated_at` used as the optimistic-locking token on save. Reused by the
  // edit-mode prefill and by the conflict dialog's "Neu laden".
  const applySpot = (s: Awaited<ReturnType<typeof getAdminSpot>>) => {
    loadedSpotRef.current = s;
    setModelPref(s.model_pref ?? "");
    setName(s.name);
    setSlug(s.slug);
    setSlugTouched(true);
    setRegionId(s.region_id ?? "");
    setDescription((s.editorial?.description as string) ?? "");
    setSafetyNotice((s.editorial?.safety_notice as string) ?? "");
    setDescriptionEn((s.editorial?.description_en as string) ?? "");
    setSafetyNoticeEn((s.editorial?.safety_notice_en as string) ?? "");
    seedImage((s.image as ImageRecord | null) ?? null);
    pickHeroFile(null);
    setCredit("");
    if (s.location) {
      setLat(String(s.location.lat));
      setLon(String(s.location.lon));
    } else {
      setLat("");
      setLon("");
    }
    const mv = s.editorial?.map_view;
    if (mv && Array.isArray(mv.center) && typeof mv.zoom === "number") {
      setMapView({ center: mv.center as [number, number], zoom: mv.zoom });
    } else {
      setMapView(null);
    }
    const nextSports = s.sports ?? [];
    setSports(nextSports);
    setLevel(s.level ?? []);
    setWaterCharacter(s.water_character ?? []);
    setStyles(synchronizeWavekiteStyle(nextSports, s.style ?? []));
    setFacing(s.facing != null ? String(s.facing) : "");
    setEditorialClassification(s.editorial_classification ?? "");
    setBeginnerOffshoreOk(s.editorial?.beginner_offshore_ok === true);
    setWaterType(s.water_type ?? []);
    setBottomType(normalizeBottomTypes(s.bottom_type));
    setBestWindDirections(s.best_wind_directions ?? []);
    setTide(typeof s.editorial?.tide === "string" ? s.editorial.tide : "");
    setFacilities(() => {
      const next = {} as Record<FacilityKind, { state: Availability; note: string }>;
      for (const k of FACILITY_KINDS) {
        const entry = s.facilities?.[k];
        next[k] = entry
          ? { state: entry.available ? "yes" : "no", note: entry.note ?? "" }
          : { state: "unknown", note: "" };
      }
      return next;
    });
    setCaptureMainBaseline(true);
  };

  // Prefill in edit mode.
  useEffect(() => {
    if (!id) return;
    let alive = true;
    getAdminSpot(id)
      .then((s) => {
        if (!alive) return;
        applySpot(s);
        markClean();
        const state = location.state as AdminNavigationState | null;
        if (state?.adminJustCreated?.id === id) {
          getReadiness(id)
            .then((result) => {
              if (!alive) return;
              setReadiness(result);
              setSavedId(id);
            })
            .catch(() => {});
        }
      })
      .catch((e) =>
        alive && setError(e instanceof ApiError ? e.message : "Laden fehlgeschlagen.")
      )
      .finally(() => alive && setLoadingExisting(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useAdminRealtimeRefresh(async () => {
    if (!id) return;
    try {
      applySpot(await getAdminSpot(id));
      markClean();
      setGalleryVersion((version) => version + 1);
      setError(null);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : "Live-Aktualisierung fehlgeschlagen.");
    }
  }, Boolean(id) && !loadingExisting && !mainDirty && !attributionDirty && !submitting
    && pickerOpen === null && duplicateConflict === null && !pendingDelete && !deleting && !attrBusy);

  useEffect(() => {
    if (loadingExisting || !location.hash) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) window.setTimeout(() => target.scrollIntoView({ block: "start" }), 0);
  }, [loadingExisting, location.hash]);

  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const buildEditorial = (): Record<string, any> => {
    const ed: Record<string, any> = {};
    if (description.trim()) ed.description = description.trim();
    if (safetyNotice.trim()) ed.safety_notice = safetyNotice.trim();
    if (descriptionEn.trim()) ed.description_en = descriptionEn.trim();
    if (safetyNoticeEn.trim()) ed.safety_notice_en = safetyNoticeEn.trim();
    if (isSurf && tide.trim()) ed.tide = tide.trim();
    if (sports.includes("kitesurf") && beginnerOffshoreOk) {
      ed.beginner_offshore_ok = true;
    }
    if (mapView) ed.map_view = mapView; // preview frame for the spot's flow map
    return ed;
  };

  const buildFacilities = () => {
    const out: Record<string, { available: boolean; note?: string }> = {};
    for (const k of FACILITY_KINDS) {
      const f = facilities[k];
      if (f.state === "unknown") continue; // omit the key entirely → shown as "unbekannt" on the spot page
      out[k] = {
        available: f.state === "yes",
        ...(f.note.trim() ? { note: f.note.trim() } : {}),
      };
    }
    return Object.keys(out).length ? out : null;
  };

  const validateLocal = (): boolean => {
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Name ist erforderlich.";
    if (!regionId) errs.region_id = "Region wählen.";
    if (lat === "" || Number.isNaN(Number(lat))) errs.lat = "Breitengrad angeben.";
    if (lon === "" || Number.isNaN(Number(lon))) errs.lon = "Längengrad angeben.";
    if (heroFile && !credit.trim()) errs.credit = "Bild-Credit angeben.";
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const sameValue = (a: unknown, b: unknown) =>
    stableFormValue(a) === stableFormValue(b);

  const buildSpotPatch = (): SpotUpdateBody => {
    const loaded = loadedSpotRef.current;
    if (!loaded) return {};
    const patch: SpotUpdateBody = {};
    const expected: Record<string, unknown> = {};
    const add = (field: keyof SpotUpdateBody, value: unknown, oldValue: unknown) => {
      if (sameValue(value, oldValue)) return;
      (patch as Record<string, unknown>)[field] = value;
      expected[field] = oldValue;
    };
    add("name", name.trim(), loaded.name);
    add("slug", effectiveSlug, loaded.slug);
    add("region_id", regionId, loaded.region_id);
    const nextLat = Number(lat);
    const nextLon = Number(lon);
    if (!sameValue(nextLat, loaded.location?.lat) || !sameValue(nextLon, loaded.location?.lon)) {
      patch.lat = nextLat;
      patch.lon = nextLon;
      expected.lat = loaded.location?.lat ?? null;
      expected.lon = loaded.location?.lon ?? null;
    }
    add("sports", sports, loaded.sports ?? []);
    add("level", level, loaded.level ?? []);
    add("water_character", waterCharacter, loaded.water_character ?? []);
    add("style", styles, loaded.style ?? []);
    add("water_type", waterType, loaded.water_type ?? []);
    add("bottom_type", bottomType, loaded.bottom_type ?? []);
    add(
      "best_wind_directions",
      bestWindDirections,
      loaded.best_wind_directions ?? [],
    );
    add("facing", facing !== "" ? Number(facing) : null, loaded.facing ?? null);
    add(
      "editorial_classification",
      editorialClassification || null,
      loaded.editorial_classification ?? null,
    );
    add("facilities", buildFacilities(), loaded.facilities ?? null);
    add("model_pref", modelPref || null, loaded.model_pref ?? null);

    const editorial: Record<string, unknown> = {};
    const expectedEditorial: Record<string, unknown> = {};
    const nextEditorial = {
      description: description.trim() || null,
      safety_notice: safetyNotice.trim() || null,
      description_en: descriptionEn.trim() || null,
      safety_notice_en: safetyNoticeEn.trim() || null,
      tide: isSurf ? tide.trim() || null : null,
      map_view: mapView,
      beginner_offshore_ok:
        sports.includes("kitesurf") && beginnerOffshoreOk ? true : null,
    };
    for (const [key, value] of Object.entries(nextEditorial)) {
      const oldValue = loaded.editorial?.[key] ?? null;
      if (!sameValue(value, oldValue)) {
        editorial[key] = value;
        expectedEditorial[key] = oldValue;
      }
    }
    if (Object.keys(editorial).length) {
      patch.editorial = editorial;
      expected.editorial = expectedEditorial;
    }
    patch.expected_values = expected;
    return patch;
  };

  const doSave = async (
    allowDuplicate = false,
    returnAfterSave = returnAfterSaveRef.current,
  ) => {
    returnAfterSaveRef.current = returnAfterSave;
    setError(null);
    setReadiness(null);
    setSubmitting(true);
    try {
      const body: SpotCreateBody = {
        name: name.trim(),
        slug: effectiveSlug || undefined,
        region_id: regionId,
        lat: Number(lat),
        lon: Number(lon),
        sports,
        level,
        water_character: waterCharacter,
        style: styles,
        water_type: waterType,
        bottom_type: bottomType,
        best_wind_directions: bestWindDirections,
        facing: facing !== "" ? Number(facing) : null,
        editorial_classification: editorialClassification || null,
        facilities: buildFacilities(),
        editorial: Object.keys(buildEditorial()).length ? buildEditorial() : null,
        allow_duplicate: allowDuplicate,
      };

      let spot;
      if (isEdit && id) {
        const patch = buildSpotPatch();
        const hasChanges = Object.keys(patch).some((key) => key !== "expected_values");
        spot = hasChanges
          ? await updateSpot(id, { ...patch, allow_duplicate: allowDuplicate })
          : loadedSpotRef.current!;
      } else {
        spot = await createSpot(body);
      }

      // The structural PATCH and the image upload are two separate requests.
      // Rebase immediately after the first succeeds: if the upload then fails,
      // retrying must not compare the already-saved fields with their stale
      // pre-save values and report a false concurrent-edit conflict.
      loadedSpotRef.current = spot;

      if (heroFile) {
        try {
          spot = await uploadHeroImage(spot.id, heroFile, credit.trim());
        } catch (uploadError) {
          if (uploadError instanceof ApiError) {
            throw new ApiError(
              `Das Bild wurde nicht hochgeladen. ${uploadError.message} Die übrigen Änderungen wurden gespeichert; das ausgewählte Bild bleibt für einen neuen Versuch erhalten.`,
              uploadError.status,
              uploadError.detail,
            );
          }
          throw new ApiError(
            "Das Bild wurde nicht hochgeladen. Die übrigen Änderungen wurden gespeichert; das ausgewählte Bild bleibt für einen neuen Versuch erhalten.",
            0,
            uploadError,
          );
        }
        setGalleryVersion((version) => version + 1);
      }

      applySpot(spot);

      const r = await getReadiness(spot.id);
      setReadiness(r);
      setSavedId(spot.id);
      pickHeroFile(null);
      setCredit("");
      markClean("main");
      setCaptureMainBaseline(true);
      if (!isEdit) {
        navigate(`/admin/spot/${spot.id}/edit`, {
          replace: true,
          state: {
            ...((location.state as AdminNavigationState | null) ?? {}),
            adminJustCreated: { id: spot.id },
          },
        });
      } else if (returnAfterSave) {
        returnAfterSaveRef.current = false;
        back.goBack();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        const duplicate = parseDuplicateConflict(err);
        if (duplicate) {
          setDuplicateConflict(duplicate);
          return;
        }
        if (err.status === 409) {
          setError(err.message);
          return;
        }
        setError(err.message);
        // FastAPI/Pydantic 422: detail may be a list of {loc, msg}.
        if (Array.isArray((err.detail as any)?.detail)) {
          const fe: Record<string, string> = {};
          for (const d of (err.detail as any).detail) {
            const loc = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : d.loc;
            fe[String(loc)] = d.msg;
          }
          setFieldErrors((prev) => ({ ...prev, ...fe }));
        }
      } else {
        setError("Unerwarteter Fehler beim Speichern.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateLocal()) return;
    void doSave();
  };

  const saveAndReturn = () => {
    setError(null);
    if (!validateLocal()) return;
    void doSave(false, true);
  };

  const regionOptions = useMemo(
    () =>
      (regions ?? [])
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, "de")),
    [regions]
  );
  const selectedRegionName =
    regionOptions.find((region) => region.id === regionId)?.name ?? "Ohne Region";
  const imageGeoVerified = currentImage?.geo_verified === true;
  const wideLayout = useDesktopViewport("(min-width: 1280px)");

  if (loadingExisting) {
    return (
      <div>
        <div className="h-8 w-64 animate-pulse rounded bg-line" />
      </div>
    );
  }

  return (
    <div className="w-full">
      <AdminBackButton onClick={back.goBack} label={back.label} className="mb-2" />
      <PageHeader
        title={isEdit ? `Spot bearbeiten — ${name || "Spot"}` : "Neuen Spot anlegen"}
      />
      <form
        id="admin-spot-form"
        onSubmit={onSubmit}
        className="pb-20 xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start xl:gap-8 xl:pb-0"
      >
        {/* Left column: editorial fields (scrolls) */}
        <div className="min-w-0 space-y-5 sm:space-y-8">
          {/* Basisdaten */}
          <CollapsibleSection id="f-basisdaten" title="Basisdaten" bodyClassName="space-y-4">
            <Field label="Name" error={fieldErrors.name}>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => {
                  markDirty("main");
                  setName(e.target.value);
                }}
                placeholder="z. B. Laboe"
              />
            </Field>
            {/* Slug ausgeblendet — wird automatisch aus dem Namen erzeugt
                (Spots werden im Admin über die ID adressiert). */}
            <Field label="Region" error={fieldErrors.region_id}>
              <select
                className={inputCls}
                value={regionId}
                disabled={regionsLoading && regionOptions.length === 0}
                onChange={(e) => {
                  markDirty("main");
                  setRegionId(e.target.value);
                }}
              >
                <option value="">
                  {regionsLoading && regionOptions.length === 0
                    ? "Regionen werden geladen…"
                    : "— Region wählen —"}
                </option>
                {regionOptions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.country ? `, ${r.country}` : ""}
                  </option>
                ))}
              </select>
            </Field>
            {isEdit && (
              <Field label="Wettermodell">
                <select
                  className={inputCls}
                  value={modelPref}
                  onChange={(e) => {
                    markDirty("main");
                    setModelPref(e.target.value);
                  }}
                >
                  <option value="">— vom Region-Default erben —</option>
                  {MODEL_PREF_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Breitengrad (lat)" error={fieldErrors.lat}>
                <input
                  className={inputCls}
                  value={lat}
                  onChange={(e) => {
                    markDirty("main");
                    setLat(e.target.value);
                  }}
                  inputMode="decimal"
                  placeholder="54.41"
                />
              </Field>
              <Field label="Längengrad (lon)" error={fieldErrors.lon}>
                <input
                  className={inputCls}
                  value={lon}
                  onChange={(e) => {
                    markDirty("main");
                    setLon(e.target.value);
                  }}
                  inputMode="decimal"
                  placeholder="10.22"
                />
              </Field>
            </div>
            <div>
              <span className="text-label font-medium text-ink">
                Position &amp; Karten-Ausschnitt
              </span>
              <div className="mt-1.5">
                <SpotMapEditor
                  lat={lat === "" ? null : Number(lat)}
                  lon={lon === "" ? null : Number(lon)}
                  mapView={mapView}
                  onPositionChange={(la, lo) => {
                    markDirty("main");
                    setLat(String(la));
                    setLon(String(lo));
                    setFieldErrors((prev) => {
                      const { lat: _l, lon: _o, ...rest } = prev;
                      return rest;
                    });
                  }}
                  onViewChange={(view) => {
                    markDirty("main");
                    setMapView(view);
                  }}
                />
              </div>
            </div>
            <Field label="Beschreibung">
              <textarea
                id="f-description"
                className={`${inputCls} min-h-[120px] resize-y scroll-mt-24`}
                value={description}
                onChange={(e) => {
                  markDirty("main");
                  setDescription(e.target.value);
                }}
                placeholder="Lage, warum Wind und Welle hier so laufen, Wasser, Einstieg, Infrastruktur – keine Gefahren, keine Wertungen …"
              />
            </Field>
            <Field
              label="Beschreibung (Englisch)"
              hint="Dieselben Inhalte wie die deutsche Beschreibung, britisches Englisch. Leer = Englisch zeigt die deutsche Fassung."
            >
              <textarea
                id="f-description-en"
                lang="en"
                className={`${inputCls} min-h-[120px] resize-y scroll-mt-24`}
                value={descriptionEn}
                onChange={(e) => {
                  markDirty("main");
                  setDescriptionEn(e.target.value);
                }}
                placeholder="Location, why wind and waves work here, water, entry, facilities …"
              />
            </Field>
            <Field
              label="Sicherheitshinweis"
              hint={`${safetyNotice.length}/2000 Zeichen · Leer speichern, um den Hinweis zu löschen.`}
              error={fieldErrors.safety_notice}
            >
              <textarea
                id="f-safety-notice"
                className={`${inputCls} min-h-[120px] resize-y scroll-mt-24`}
                value={safetyNotice}
                maxLength={2000}
                onChange={(event) => {
                  markDirty("main");
                  setSafetyNotice(event.target.value);
                }}
                placeholder="Strömungen, Hindernisse, Schiffsverkehr, volle Startzonen …"
              />
            </Field>
            <Field
              label="Sicherheitshinweis (Englisch)"
              hint={`${safetyNoticeEn.length}/2000 Zeichen · Dieselben Gefahren wie der deutsche Hinweis. Leer = Englisch zeigt den deutschen Hinweis.`}
              error={fieldErrors.safety_notice_en}
            >
              <textarea
                id="f-safety-notice-en"
                lang="en"
                className={`${inputCls} min-h-[120px] resize-y scroll-mt-24`}
                value={safetyNoticeEn}
                maxLength={2000}
                onChange={(event) => {
                  markDirty("main");
                  setSafetyNoticeEn(event.target.value);
                }}
                placeholder="Currents, obstacles, boat traffic, crowded launch zones …"
              />
            </Field>
            <Field
              label="Redaktionelle Einordnung"
              hint="Optional und unabhängig von der Herkunft des Eintrags."
            >
              <select
                className={inputCls}
                value={editorialClassification}
                onChange={(event) => {
                  markDirty("main");
                  setEditorialClassification(event.target.value as EditorialClassification | "");
                }}
              >
                <option value="">— noch nicht eingeordnet —</option>
                <option value="world_class">World Class</option>
                <option value="worth_trip">Eine Reise wert</option>
              </select>
            </Field>
          </CollapsibleSection>

          {/* Sportarten */}
          <CollapsibleSection id="f-sportarten" title="Sportarten">
            <div className="flex flex-wrap gap-1.5">
              {SPORTS.map((s) => (
                <Chip
                  key={s}
                  active={sports.includes(s)}
                  onClick={() => {
                    markDirty("main");
                    const nextSports = toggle(sports, s);
                    setSports(nextSports);
                    setStyles((current) => synchronizeWavekiteStyle(nextSports, current));
                  }}
                >
                  {sportLabel(s)}
                </Chip>
              ))}
            </div>
          </CollapsibleSection>

          {/* Kategorien — five axes as chip-groups. Two-column grid from xl so
              the axes pair up instead of running down half the viewport. */}
          <CollapsibleSection id="f-kategorien" title="Kategorien">
            <p className="-mt-1 mb-4 text-caption text-muted">
              Alle Felder: Mehrfachauswahl.
            </p>
            <div className="grid gap-x-6 gap-y-5 xl:grid-cols-2">
              <Field label="Level">
                <div id="f-level" className="flex flex-wrap gap-1.5 scroll-mt-24">
                  {LEVELS.map((l) => (
                    <Chip
                      key={l}
                      active={level.includes(l)}
                      onClick={() => {
                        markDirty("main");
                        setLevel(toggle(level, l));
                      }}
                    >
                      {levelLabel(l)}
                    </Chip>
                  ))}
                </div>
              </Field>
              <Field label="Wasserart" required>
                <div id="f-water_character" className="flex flex-wrap gap-1.5 scroll-mt-24">
                  {WATER_CHARACTERS.map((w) => (
                    <Chip
                      key={w}
                      active={waterCharacter.includes(w)}
                      onClick={() => {
                        markDirty("main");
                        setWaterCharacter(toggle(waterCharacter, w));
                      }}
                    >
                      {waterCharacterLabel(w)}
                    </Chip>
                  ))}
                </div>
              </Field>
              <Field label="Wassertyp">
                <div id="f-water_type" className="flex flex-wrap gap-1.5 scroll-mt-24">
                  {WATER_TYPES.map((w) => (
                    <Chip
                      key={w}
                      active={waterType.includes(w)}
                      onClick={() => {
                        markDirty("main");
                        setWaterType(toggle(waterType, w));
                      }}
                    >
                      {waterTypeLabel(w)}
                    </Chip>
                  ))}
                </div>
              </Field>
              <Field label="Fahrstil">
                <div className="flex flex-wrap gap-1.5" aria-describedby="wavekite-sync-hint">
                  {STYLES.map((s) => (
                    <Chip
                      key={s}
                      active={styles.includes(s)}
                      onClick={() => {
                        markDirty("main");
                        if (s === "wavekite") {
                          const nextSports = Array.from(new Set([...sports, "kitesurf", "surf"]));
                          setSports(nextSports);
                          setStyles((current) => synchronizeWavekiteStyle(nextSports, current));
                          return;
                        }
                        setStyles(toggle(styles, s));
                      }}
                    >
                      {styleLabel(s)}
                    </Chip>
                  ))}
                </div>
                <p id="wavekite-sync-hint" className="mt-2 text-caption text-muted">
                  Wavekite wird automatisch aktiviert, sobald Kitesurfen und Surfen gewählt sind.
                  Die Auswahl von Wavekite ergänzt beide Sportarten ebenfalls automatisch.
                </p>
              </Field>
              <Field label="Untergrund">
                <div id="f-bottom_type" className="flex flex-wrap gap-1.5 scroll-mt-24">
                  {BOTTOM_TYPES.map((bottom) => (
                    <Chip
                      key={bottom}
                      active={bottomType.includes(bottom)}
                      onClick={() => {
                        markDirty("main");
                        if (bottom === "mixed") {
                          setBottomType(bottomType.includes(bottom) ? [] : [bottom]);
                        } else {
                          setBottomType(toggle(bottomType.filter((v) => v !== "mixed"), bottom));
                        }
                      }}
                    >
                      {bottomTypeLabel(bottom)}
                    </Chip>
                  ))}
                </div>
              </Field>
              <Field
                label="Beste Windrichtung"
                hint="Meteorologische Richtung: Der Wind kommt aus der gewählten Himmelsrichtung. Mehrfachauswahl möglich."
              >
                <div
                  id="f-best_wind_directions"
                  className="grid grid-cols-4 gap-1.5 scroll-mt-24 sm:grid-cols-8 xl:grid-cols-4"
                >
                  {WIND_DIRECTIONS.map((direction) => (
                    <Chip
                      key={direction}
                      active={bestWindDirections.includes(direction)}
                      onClick={() => {
                        markDirty("main");
                        setBestWindDirections(toggle(bestWindDirections, direction));
                      }}
                    >
                      {windDirectionLabel(direction)}
                    </Chip>
                  ))}
                </div>
              </Field>
            </div>
          </CollapsibleSection>

          {/* Ausrichtung */}
          <CollapsibleSection id="f-ausrichtung" title="Ausrichtung" mobileDefaultOpen={false} bodyClassName="space-y-4">
            <Field label="Spot-/Strandausrichtung (0–359°)" hint="Redaktioneller Orientierungswert des Spots. Keine aktuelle Windrichtung und keine Küstennormale.">
              <input
                className={inputCls}
                value={facing}
                onChange={(e) => {
                  markDirty("main");
                  setFacing(e.target.value);
                }}
                inputMode="numeric"
                placeholder="45"
              />
            </Field>
            {sports.includes("kitesurf") && (
              <label className="flex items-start gap-3 rounded-md border border-admin-border bg-admin-bg px-3 py-3 text-label text-admin-fg2">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-admin-border"
                  checked={beginnerOffshoreOk}
                  onChange={(event) => {
                    markDirty("main");
                    setBeginnerOffshoreOk(event.target.checked);
                  }}
                />
                <span>
                  Offshore für Anfänger freigeben
                  <span className="mt-0.5 block text-caption text-muted">
                    Nur für geschützte, fachlich geprüfte Reviere wie flache Lagunen.
                  </span>
                </span>
              </label>
            )}
            {/* Gezeiten (Tide) ausgeblendet — wird später überarbeitet. Wert
                bleibt erhalten und wird weiterhin gespeichert. */}
          </CollapsibleSection>

          {/* Facilities */}
          <CollapsibleSection id="f-facilities" title="Facilities" mobileDefaultOpen={false}>
            <p className="-mt-3 text-caption text-muted">
              „Unbekannt" zeigt auf der Spot-Seite einen eigenen, gedämpften Zustand — nicht
              „nicht vorhanden".
            </p>
            <div className="mt-3 space-y-3">
              {FACILITY_KINDS.map((k) => (
                <div
                  key={k}
                  data-facility-row={k}
                  className="rounded-lg border border-admin-border bg-admin-bg p-4"
                >
                  <span className="block text-label font-medium text-ink">
                    {facilityLabel(k)}
                  </span>
                  <div className="mt-3 grid min-w-0 gap-3">
                    <div
                      data-facility-availability={k}
                      className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3"
                    >
                      {(
                        [
                          ["yes", "Vorhanden"],
                          ["no", "Nicht vorhanden"],
                          ["unknown", "Unbekannt"],
                        ] as [Availability, string][]
                      ).map(([st, label]) => (
                        <Chip
                          key={st}
                          active={facilities[k].state === st}
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center whitespace-nowrap px-4"
                          onClick={() => {
                            markDirty("main");
                            setFacilities((prev) => ({
                              ...prev,
                              [k]: { ...prev[k], state: st },
                            }));
                          }}
                        >
                          {label}
                        </Chip>
                      ))}
                    </div>
                    <input
                      className={`${inputCls} min-w-0 disabled:cursor-not-allowed disabled:opacity-50`}
                      value={facilities[k].note}
                      disabled={facilities[k].state === "unknown"}
                      onChange={(e) => {
                        markDirty("main");
                        setFacilities((prev) => ({
                          ...prev,
                          [k]: { ...prev[k], note: e.target.value },
                        }));
                      }}
                      placeholder={
                        facilities[k].state === "unknown" ? "Notiz (erst bei ja/nein)" : "Notiz (optional)"
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            id="f-hero"
            title="Headerbild ausrichten"
            mobileDefaultOpen={false}
            aside={
              isEdit && id ? (
                <Button variant="primary" onClick={() => setPickerOpen("hero")}>
                  Bild suchen
                </Button>
              ) : null
            }
          >
            {heroFile && heroPreviewUrl && (
              <div className="space-y-2">
                <p className="text-label font-medium text-admin-fg">Neues Hero-Bild</p>
                <div className="aspect-[21/9] overflow-hidden rounded-lg bg-admin-bg">
                  <img
                    src={heroPreviewUrl}
                    alt="Vorschau des neuen Hero-Bildes"
                    className="h-full w-full object-cover"
                  />
                </div>
                <p className="text-caption text-admin-muted">
                  Ersetzt das bisherige Hero-Bild beim Speichern.
                </p>
              </div>
            )}
            {!heroFile && currentImage?.url && (
              <div className="space-y-6">
                {/* Ausschnitte — Desktop und Mobile nebeneinander ab md+.
                    Beides sind Landscape-Crops derselben Datei; das vertikale
                    Stapeln lohnt nur auf schmalen Viewports. */}
                <div>
                  <p className="text-label font-medium text-admin-fg">Bildposition und Drehung</p>
                  <p className="mt-0.5 text-caption text-muted">
                    Oben den Horizont gerade drehen, darunter das Bild für Desktop und Mobile verschieben.
                  </p>
                  <div className="mt-3 grid gap-6 md:grid-cols-2">
                    <div>
                      <p className="text-caption uppercase tracking-caps text-muted">Desktop · 21:9</p>
                      <div className="mt-1.5">
                        <ImageFocalEditor
                          url={currentImage.url}
                          width={currentImage.width}
                          focal={currentImage.focal}
                          rotation={currentImage.rotation ?? 0}
                          aspect="21 / 9"
                          showRotationControl
                          onSave={async (x, y) => {
                            if (!id) return;
                            const spot = await setSpotImageFocal(id, x, y);
                            seedImage((spot.image as ImageRecord | null) ?? null);
                          }}
                          onRotationSave={async (rotation) => {
                            if (!id) return;
                            const spot = await setSpotImageRotation(id, rotation);
                            seedImage((spot.image as ImageRecord | null) ?? null);
                          }}
                        />
                      </div>
                    </div>
                    <div>
                      <p className="text-caption uppercase tracking-caps text-muted">Mobile · 16:9</p>
                      <div className="mt-1.5">
                        <ImageFocalEditor
                          url={currentImage.url}
                          width={currentImage.width}
                          focal={currentImage.focal_mobile ?? currentImage.focal}
                          rotation={currentImage.rotation ?? 0}
                          aspect="16 / 9"
                          onSave={async (x, y) => {
                            if (!id) return;
                            const spot = await setSpotImageFocalMobile(id, { x, y });
                            seedImage((spot.image as ImageRecord | null) ?? null);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Legacy images may not carry geo_verified; treat them as
                    unverified and keep the control visible after verification. */}
                {id && (
                  <div className={`flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 ${
                    imageGeoVerified
                      ? "border-admin-success-border bg-admin-success-bg"
                      : "border-admin-warning-border bg-admin-warning-bg"
                  }`}>
                    <span aria-live="polite" className={`text-label font-medium ${
                      imageGeoVerified ? "text-admin-success" : "text-admin-warning"
                    }`}>
                      {imageGeoVerified ? "Ortsbezug geprüft" : "Ortsbezug ungeprüft"}
                    </span>
                    <Button
                      variant="secondary"
                      className="ml-auto"
                      disabled={geoBusy}
                      onClick={async () => {
                        setGeoBusy(true);
                        setError(null);
                        try {
                          const spot = await setSpotImageGeoVerified(id, !imageGeoVerified);
                          seedImage((spot.image as ImageRecord | null) ?? null);
                        } catch (e) {
                          setError(e instanceof ApiError ? e.message : "Ortsbezug konnte nicht gespeichert werden.");
                        } finally {
                          setGeoBusy(false);
                        }
                      }}
                    >
                      {geoBusy ? "Speichern…" : imageGeoVerified ? "Prüfung zurücknehmen" : "Ortsbezug prüfen"}
                    </Button>
                  </div>
                )}

                {/* Bildnachweis — flach, kein Nested-Card. Drei Eingaben eine
                    Zeile, Aktion und Meldung rechts. */}
                <div>
                  <p className="text-label font-medium text-admin-fg">Bildnachweis</p>
                  <p className="mt-0.5 text-caption text-muted">
                    Urheber, Lizenz und Quelle des aktuellen Bilds — ohne neu hochzuladen.
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Field label="Urheber / Credit">
                      <input
                        className={inputCls}
                        value={attrCredit}
                        onChange={(e) => {
                          markDirty("attribution");
                          setAttrCredit(e.target.value);
                        }}
                        placeholder="Fotograf:in"
                      />
                    </Field>
                    <Field label="Lizenz">
                      <input
                        className={inputCls}
                        value={attrLicense}
                        onChange={(e) => {
                          markDirty("attribution");
                          setAttrLicense(e.target.value);
                        }}
                        placeholder="z. B. CC BY-SA 4.0"
                      />
                    </Field>
                    <Field label="Quelle">
                      <input
                        className={inputCls}
                        value={attrSource}
                        onChange={(e) => {
                          markDirty("attribution");
                          setAttrSource(e.target.value);
                        }}
                        placeholder="z. B. wikimedia_commons"
                      />
                    </Field>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <Button
                      variant="secondary"
                      onClick={saveAttribution}
                      disabled={
                        attrBusy ||
                        !attrCredit.trim() ||
                        !attrLicense.trim() ||
                        !attrSource.trim()
                      }
                    >
                      {attrBusy ? "Speichern…" : "Bildnachweis speichern"}
                    </Button>
                    {attrMsg && (
                      <span className="text-caption font-medium text-admin-success">{attrMsg}</span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Bild hochladen — schlanker Trigger, keine Dropzone/Info-Kachel.
                Validierung läuft weiterhin über validateHeroFile; Fehlgründe
                erscheinen inline unter dem Button. */}
            <div className={currentImage?.url ? "mt-6 border-t border-admin-border pt-6" : "mt-4"}>
              <input
                ref={heroInputRef}
                type="file"
                accept={IMAGE_ACCEPT}
                className="hidden"
                onChange={async (e) => {
                  const picked = e.target.files?.[0];
                  // Reset the value so re-selecting the same file re-triggers change.
                  e.target.value = "";
                  setHeroUploadError(null);
                  if (!picked) return;
                  const pickGeneration = ++heroPickGenerationRef.current;
                  // iPhone HEIC/AVIF → JPEG, so preview, gate and server all see JPEG.
                  let file: File;
                  try {
                    file = await normalizeImageFile(picked);
                  } catch (err) {
                    if (pickGeneration !== heroPickGenerationRef.current) return;
                    setHeroUploadError(
                      err instanceof ImageConversionError ? err.message : "Bild konnte nicht gelesen werden.",
                    );
                    return;
                  }
                  if (pickGeneration !== heroPickGenerationRef.current) return;
                  const res = await validateHeroFile(file);
                  if (pickGeneration !== heroPickGenerationRef.current) return;
                  // Admin accepts below-minimum images (warn later on read).
                  if (res.ok || (!res.ok && res.belowMin)) {
                    markDirty("main");
                    pickHeroFile(file);
                  } else {
                    setHeroUploadError(res.reason);
                  }
                }}
              />
              <Button variant="secondary" onClick={() => heroInputRef.current?.click()}>
                Bild hochladen
              </Button>
              {heroFile && (
                <Button variant="secondary" className="ml-2" onClick={() => {
                  pickHeroFile(null);
                  setCredit("");
                }}>
                  Auswahl verwerfen
                </Button>
              )}
              {heroFile && (
                <p className="mt-2 text-caption text-admin-muted">
                  Ausgewählt: <span className="font-medium text-admin-fg">{heroFile.name}</span>
                </p>
              )}
              {heroUploadError && (
                <p role="alert" className="mt-2 text-caption font-medium text-admin-danger">
                  {heroUploadError}
                </p>
              )}
              {heroFile && (
                <div className="mt-3 max-w-md">
                  <Field label="Bild-Credit / Urheber" error={fieldErrors.credit}>
                    <input
                      className={inputCls}
                      value={credit}
                      onChange={(e) => {
                        markDirty("main");
                        setCredit(e.target.value);
                      }}
                      placeholder="Fotograf:in / Quelle"
                    />
                  </Field>
                </div>
              )}
            </div>
          </CollapsibleSection>

          {/* Galerie: Bilder aus dem Media-Picker (Multi-Select). Aktionen aus
              der Community-Moderation weiter unten im GalleryManager. */}
          {isEdit && id && (
            <CollapsibleSection
              id="f-galerie"
              title="Galerie"
              mobileDefaultOpen={false}
              aside={
                <Button variant="primary" onClick={() => setPickerOpen("gallery")}>
                  Bild suchen
                </Button>
              }
            >
              <p className="-mt-3 text-caption text-muted">
                „Bild suchen" öffnet den Picker im Galerie-Modus: mehrere Treffer
                markieren, alle werden gemeinsam adoptiert. Einzelne Bilder unten
                entfernen.
              </p>
              <div className="mt-4">
                <GalleryManager
                  key={galleryVersion}
                  entityType="spot"
                  entityId={id}
                  onHeroChanged={async () => {
                    const spot = await getAdminSpot(id);
                    seedImage((spot.image as ImageRecord | null) ?? null);
                  }}
                />
              </div>
            </CollapsibleSection>
          )}

          {isEdit && id && pickerOpen && (
            <MediaPicker
              entityType="spot"
              entityId={id}
              open
              initialRole={pickerOpen}
              onClose={() => setPickerOpen(null)}
              onAdopted={({ role, image }) => {
                if (role === "hero") seedImage(image);
                setGalleryVersion((v) => v + 1);
              }}
            />
          )}

          {/* Kommentare: per-spot moderation (verbergen/wiederherstellen) */}
          {isEdit && id && (
            <CollapsibleSection id="f-kommentare" title="Kommentare" mobileDefaultOpen={false}>
              <p className="-mt-3 mb-4 text-caption text-muted">
                Alle Kommentare zu diesem Spot — Antworten stehen unter ihrem
                Ausgangskommentar. Verborgene bleiben hier sichtbar und lassen
                sich wiederherstellen.
              </p>
              <SpotCommentsPanel spotId={id} />
            </CollapsibleSection>
          )}

          {/* Danger zone: permanently delete the spot (edit mode only). */}
          {isEdit && id && (
            <CollapsibleSection id="f-loeschen" title="Spot löschen" tone="danger" mobileDefaultOpen={false}>
              <p className="-mt-3 text-label text-admin-fg2">
                Löscht diesen Spot endgültig samt aller Bewertungen, Tipps, Bilder
                und Klimatologie. Das lässt sich nicht rückgängig machen — zum
                Ausblenden lieber „Archivieren" verwenden.
              </p>
              <Button
                variant="destructive"
                className="mt-4"
                disabled={deleting}
                onClick={() => setPendingDelete(true)}
              >
                Spot löschen
              </Button>
            </CollapsibleSection>
          )}

        </div>

        {/* Right column: part of the normal page flow. It starts on the same
            grid row as "Basisdaten", but deliberately does not follow the
            operator while the long form scrolls. */}
        <aside
          data-spot-edit-rail
          className="mt-8 space-y-4 xl:mt-0 xl:self-start"
        >
          {isEdit && id ? (
            <div id="f-operations" className="scroll-mt-24">
              <SpotOpsPanel
                spotId={id}
                spotName={name}
                regionName={selectedRegionName}
                origin={loadedSpotRef.current?.origin}
                contributorName={loadedSpotRef.current?.contributor_name}
                onGapClick={focusGap}
                submitting={submitting}
                saveLabel="Änderungen speichern"
                secondarySaveAction={
                  <Button variant="secondary" block disabled={submitting} onClick={saveAndReturn}>
                    Speichern und zurück
                  </Button>
                }
                previewHref={spotPath({
                  id,
                  slug: loadedSpotRef.current?.slug,
                  name: loadedSpotRef.current?.name ?? name,
                })}
                cancelSlot={
                  <AdminBackButton
                    onClick={back.goBack}
                    label={back.label}
                    text="Abbrechen"
                    showIcon={false}
                  />
                }
              />
            </div>
          ) : (
            // New spot: no ops panel yet (no id to fetch readiness for), so
            // a minimal card holds the primary action until the first save.
            <div className="rounded-lg border border-admin-border bg-admin-surface p-4">
              <Button type="submit" variant="primary" block disabled={submitting} className="min-h-11">
                {submitting ? "Speichern …" : "Spot anlegen"}
              </Button>
              <div className="mt-3 text-label">
                <AdminBackButton
                  onClick={back.goBack}
                  label={back.label}
                  text="Abbrechen"
                  showIcon={false}
                />
              </div>
            </div>
          )}

          {/* Save-Feedback + Fehler sitzen unter der Kachel, damit deren
              Oberkante bündig mit „Basisdaten" bleibt. */}
          {savedId && readiness && (
            <div className="rounded-lg border border-admin-success-border bg-admin-success-bg p-4">
              <p className="text-ui font-semibold text-admin-success">
                ✓ Gespeichert.{" "}
                {readiness.ready
                  ? "Der Spot erfüllt alle Pflichtfelder und kann live gehen."
                  : "Für die Veröffentlichung fehlen noch Angaben:"}
              </p>
              {!readiness.ready && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {readiness.gaps.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => focusGap(g)}
                      className="rounded-md border border-admin-border bg-admin-surface px-2 py-0.5 text-caption font-medium text-admin-fg2 transition-colors hover:border-admin-border-strong"
                    >
                      {gapLabel(g)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <ErrorBanner
              title="Änderungen konnten nicht vollständig gespeichert werden."
              message={error}
            />
          )}
        </aside>
      </form>

      {/* Desktop keeps the self-contained floating pill; below `xl` its two
          controls move into the action bar, so the form never stacks two
          floating bars. Exactly one variant is mounted (the component owns
          find-in-page state and ids, which must not exist twice). */}
      {wideLayout && <FormNavBar />}

      {/* One row: Abbrechen left, the section/search controls centred,
          Speichern right. The bar sits above the page's own layers — at the
          old z-30 the spot map covered it while scrolling. */}
      {!wideLayout && (
        <div className="fixed inset-x-0 bottom-0 z-[1100] flex items-center gap-2 border-t border-admin-border bg-admin-surface px-4 py-3 sm:bg-admin-surface/95 sm:backdrop-blur">
          <AdminBackButton
            onClick={back.goBack}
            label={back.label}
            text="Abbrechen"
            showIcon={false}
            className="min-h-11 flex-1 justify-center"
          />
          <FormNavBar variant="inline" />
          <Button
            type="submit"
            form="admin-spot-form"
            variant="primary"
            disabled={submitting}
            className="min-h-11 flex-1"
          >
            {submitting ? "Speichern …" : isEdit ? "Speichern" : "Spot anlegen"}
          </Button>
        </div>
      )}

      <DuplicateWarningDialog
        conflict={duplicateConflict}
        busy={submitting}
        onClose={() => setDuplicateConflict(null)}
        onOverride={() => {
          setDuplicateConflict(null);
          void doSave(true);
        }}
      />
      <UnsavedChangesDialog blocker={blocker} />

      <DeleteConfirmDialog
        open={pendingDelete}
        name={name.trim() || "Spot"}
        consequences="Löscht diesen Spot samt aller Bewertungen, Tipps, Bilder und Klimatologie."
        busy={deleting}
        onConfirm={onDelete}
        onCancel={() => setPendingDelete(false)}
      />
    </div>
  );
}
