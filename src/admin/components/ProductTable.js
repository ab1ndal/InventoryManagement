import React, {
  useImperativeHandle,
  forwardRef,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import ProductRow from "./ProductRow";
import { supabase } from "../../lib/supabaseClient";
import { saveProductEdit } from "../lib/productEdit";
import { toast } from "sonner";
import { Input } from "../../components/ui/input";
import { FilterText, FilterNumber } from "./filters/FilterControls";
import { Button } from "../../components/ui/button";
import { Loader2 } from "lucide-react";
import { fetchAllRowsParallel } from "../lib/fetchAllRows";

const NO_CATEGORIES = [];

const ProductTable = forwardRef(
  (
    {
      categories,
      onProductUpdate,
      filters,
      setFilters,
      debouncedFilters,
      refreshFlag,
      onProductAdd,
      isSuperAdmin,
    },
    ref
  ) => {

    const [currentPage, setCurrentPage] = useState(0);
    const [inputPage, setInputPage] = useState("1");
    const rowsPerPage = 15;
    // Categories arrive after the first product read. Only a category filter uses them, so
    // without one their arrival must not start the whole product read again.
    const categoriesForFilter = debouncedFilters.category ? categories : NO_CATEGORIES;
    const [products, setProducts] = useState([]);
    const [variants, setVariants] = useState([]);
    const [filteredProductIds, setFilteredProductIds] = useState([]);
    const [loading, setLoading] = useState(false);
    const keyCache = useRef(new Map());
    const idsLoaded = useRef(false);

    useImperativeHandle(ref, () => ({
      addProductToTable,
      updateProductInTable,
    }));

    const productIdSortKey = useCallback((id) => {
      const cache = keyCache.current;
      const cached = cache.get(id);
      if (cached) return cached;
      const m = /^BC(\d{2})(\d+)$/.exec(id);
      const key = m ? m[1] + m[2].padStart(6, "0") : "ZZ" + id;
      cache.set(id, key);
      return key;
    }, []);

    const fetchMatchingProductIds = useCallback(async () => {
      // Build a reusable filtered query builder — filters are pushed to the DB,
      // but we still batch with .range() to respect PostgREST's max_rows cap.
      const buildProductQuery = (selectOptions) => {
        let q = supabase.from("products_admin").select("productid", selectOptions).order("productid");
        if (debouncedFilters.productid)
          q = q.ilike("productid", `%${debouncedFilters.productid}%`);
        if (debouncedFilters.fabric)
          q = q.ilike("fabric", `%${debouncedFilters.fabric}%`);
        if (debouncedFilters.description)
          q = q.ilike("description", `%${debouncedFilters.description}%`);
        if (debouncedFilters.purchaseMin !== "")
          q = q.gte("purchaseprice", Number(debouncedFilters.purchaseMin));
        if (debouncedFilters.purchaseMax !== "")
          q = q.lte("purchaseprice", Number(debouncedFilters.purchaseMax));
        if (debouncedFilters.retailMin !== "")
          q = q.gte("retailprice", Number(debouncedFilters.retailMin));
        if (debouncedFilters.retailMax !== "")
          q = q.lte("retailprice", Number(debouncedFilters.retailMax));
        // Discount price = purchaseprice * 1.3 — convert bounds back to purchaseprice
        if (debouncedFilters.discountPriceMin !== "")
          q = q.gte("purchaseprice", Number(debouncedFilters.discountPriceMin) / 1.3);
        if (debouncedFilters.discountPriceMax !== "")
          q = q.lte("purchaseprice", Number(debouncedFilters.discountPriceMax) / 1.3);
        if (debouncedFilters.category) {
          const matchingCatIds = categoriesForFilter
            .filter((cat) =>
              cat.name.toLowerCase().includes(debouncedFilters.category.toLowerCase())
            )
            .map((cat) => cat.categoryid);
          if (matchingCatIds.length === 0) return null; // signal: no matches possible
          q = q.in("categoryid", matchingCatIds);
        }
        // Same blank test the storefront title uses: no detail means a shared title like "Silk Saree".
        if (debouncedFilters.needsTitle)
          q = q.or("title_detail.is.null,title_detail.eq.");
        return q;
      };

      // Probe once for the "no category matches" case; each page builds its own fresh query.
      if (buildProductQuery() === null) return [];
      // Paged reads stay under PostgREST's max_rows cap; all pages, and the variant and photo
      // reads below, are requested together rather than one after another.
      const productIdsRead = fetchAllRowsParallel(buildProductQuery);
      let variantIdsRead = null;
      let photoIdsRead = null;

      // Variant-level filters (size, color, stock)
      const hasText = (s) => typeof s === "string" && s.trim() !== "";
      const isNumberSet = (v) => v !== "" && v != null;

      if (
        hasText(debouncedFilters.size) ||
        hasText(debouncedFilters.color) ||
        isNumberSet(debouncedFilters.stockMin) ||
        isNumberSet(debouncedFilters.stockMax)
      ) {
        const toNumberOrNull = (val) =>
          val !== "" && val != null && !Number.isNaN(Number(val))
            ? Number(val)
            : null;
        const stockMinNumber = toNumberOrNull(debouncedFilters.stockMin);
        const stockMaxNumber = toNumberOrNull(debouncedFilters.stockMax);

        const buildVarQuery = (selectOptions) => {
          let q = supabase
            .from("productsizecolors")
            .select("productid", selectOptions)
            .order("productid")
            .order("variantid");
          if (debouncedFilters.size)
            q = q.ilike("size", `%${debouncedFilters.size}%`);
          if (debouncedFilters.color) {
            const colorFilters = debouncedFilters.color
              .split(",")
              .map((c) => c.trim())
              .filter((c) => c.length > 0);
            if (colorFilters.length > 1) {
              q = q.or(colorFilters.map((c) => `color.ilike.%${c}%`).join(","));
            } else {
              q = q.ilike("color", `%${colorFilters[0]}%`);
            }
          }
          if (stockMinNumber !== null) q = q.gte("stock", stockMinNumber);
          if (stockMaxNumber !== null) q = q.lte("stock", stockMaxNumber);
          return q;
        };

        variantIdsRead = fetchAllRowsParallel(buildVarQuery);
      }

      // Only photographed products are live, so those are the titles worth filling first.
      if (debouncedFilters.needsTitle) {
        photoIdsRead = fetchAllRowsParallel((selectOptions) =>
          supabase
            .from("productimages")
            .select("productid", selectOptions)
            .order("productid")
            .order("imageid")
        );
      }

      const [productRows, variantRows, photoRows] = await Promise.all([
        productIdsRead,
        variantIdsRead,
        photoIdsRead,
      ]);
      const allIds = new Set(productRows.map((p) => p.productid));
      if (variantRows) {
        const matchingFromVariants = new Set(variantRows.map((v) => v.productid));
        for (const id of Array.from(allIds)) {
          if (!matchingFromVariants.has(id)) allIds.delete(id);
        }
      }
      if (photoRows) {
        const withPhoto = new Set(photoRows.map((i) => i.productid));
        for (const id of Array.from(allIds)) {
          if (!withPhoto.has(id)) allIds.delete(id);
        }
      }

      return Array.from(allIds);
    }, [debouncedFilters, categoriesForFilter]);

    const fetchPaginatedProducts = useCallback(
      async (productIds, page = 0) => {
        const uniqueIds = Array.from(new Set(productIds));
        const keyed = uniqueIds.map((id) => ({
          id,
          key: productIdSortKey(id),
        }));
        keyed.sort((a, b) => a.key.localeCompare(b.key));
        const sortedIds = keyed.map((x) => x.id);

        const idsForPage = sortedIds.slice(
          page * rowsPerPage,
          (page + 1) * rowsPerPage
        );
        if (idsForPage.length === 0) return { products: [], variants: [] };

        const [
          { data: prods, error: prodsError },
          { data: vars, error: varsError },
        ] = await Promise.all([
          supabase.from("products_admin").select("*").in("productid", idsForPage),
          supabase.from("productsizecolors").select("*").in("productid", idsForPage),
        ]);
        // A failed variant read would otherwise show every product on the page with no stock.
        if (prodsError) throw prodsError;
        if (varsError) throw varsError;

        const pos = new Map(idsForPage.map((id, i) => [id, i]));
        const byPageOrder = (a, b) =>
          (pos.get(a.productid) ?? 0) - (pos.get(b.productid) ?? 0);

        const prodsOrdered = (prods ?? []).slice().sort(byPageOrder);
        const varsOrdered = (vars ?? []).slice().sort(byPageOrder);

        return { products: prodsOrdered, variants: varsOrdered };
      },
      [rowsPerPage, productIdSortKey]
    );

    useEffect(() => {
      // Only finds the matching ids: the effect below loads the page for them, so that page is
      // read once rather than here and again when the ids change.
      const loadMatchingIds = async () => {
        setLoading(true);
        try {
          const matchingIds = await fetchMatchingProductIds();
          setFilteredProductIds(matchingIds);
          setCurrentPage(0);
          idsLoaded.current = true;
        } catch (err) {
          console.error("[ProductTable] product read failed:", err.message);
          setLoading(false);
        }
      };
      loadMatchingIds();
    }, [debouncedFilters, refreshFlag, fetchMatchingProductIds]);

    useEffect(() => {
      // Before the first id read there is no page to show yet; the spinner stays up.
      if (!idsLoaded.current) return;
      const loadPage = async () => {
        setLoading(true);
        try {
          const { products: pageProducts, variants: pageVariants } =
            await fetchPaginatedProducts(filteredProductIds, currentPage);
          setProducts(pageProducts);
          setVariants(pageVariants);
        } catch (err) {
          console.error("[ProductTable] page read failed:", err.message);
          // Rows from another page under this page number would mislead, so show none.
          setProducts([]);
          setVariants([]);
        }
        setLoading(false);
      };
      loadPage();
    }, [currentPage, filteredProductIds, fetchPaginatedProducts]);

    // Stock also changes on the phone, in billing and online, so coming back to this tab reads the
    // rows again. Never under an open form: its stock changes are worked out from these rows.
    useEffect(() => {
      const formOpen = () => document.querySelector('[role="dialog"]') !== null;
      const refresh = async () => {
        if (document.visibilityState !== "visible" || !idsLoaded.current || formOpen()) return;
        try {
          const [ids, page] = await Promise.all([
            fetchMatchingProductIds(),
            fetchPaginatedProducts(filteredProductIds, currentPage),
          ]);
          if (formOpen()) return;
          setProducts(page.products);
          setVariants(page.variants);
          const known = new Set(filteredProductIds);
          if (ids.length !== known.size || ids.some((id) => !known.has(id))) setFilteredProductIds(ids);
        } catch (err) {
          console.error("[ProductTable] refresh failed:", err.message);
        }
      };
      document.addEventListener("visibilitychange", refresh);
      return () => document.removeEventListener("visibilitychange", refresh);
    }, [currentPage, filteredProductIds, fetchMatchingProductIds, fetchPaginatedProducts]);

    useEffect(() => {
      setInputPage((currentPage + 1).toString());
    }, [currentPage]);

    const pageCount = Math.ceil(filteredProductIds.length / rowsPerPage);


    const handlePageInput = () => {
      const newPage = parseInt(inputPage) - 1;
      if (!isNaN(newPage) && newPage >= 0 && newPage < pageCount) {
        setCurrentPage(newPage);
      }
      setInputPage((currentPage + 1).toString());
    };

    const handleProductSave = async (updatedProduct, deletedVariants = []) => {
      try {
        const { productData, upserts, photoError } = await saveProductEdit(supabase, {
          updatedProduct,
          deletedVariants,
          oldProduct: products.find((p) => p.productid === updatedProduct.productid),
          loadedVariants: variants,
          categories,
          // Recorded straight away: a retry after a later failure must not apply this delta twice.
          onStockApplied: (variantid, delta) =>
            setVariants((prev) =>
              prev.map((v) =>
                v.variantid === variantid
                  ? { ...v, stock: Number(v.stock ?? 0) + delta }
                  : v
              )
            ),
        });

        updateProductInTable(productData, upserts, deletedVariants);

        if (onProductUpdate) await onProductUpdate();
        toast.success("Product Updated", {
          description: photoError ?? `Saved changes to ${productData.name}`,
        });
      } catch (error) {
        console.error("Product update error:", error);
        toast.error("Update Failed", { description: error.message });
        throw error; // Keeps the edit dialog open with what was entered.
      }
    };

    const addProductToTable = (newProduct, newVariants) => {
      setFilteredProductIds((prev) => {
        const newIds = [...prev, newProduct.productid];
        setCurrentPage(Math.floor((newIds.length - 1) / rowsPerPage)); // use new length
        return newIds;
      });
      setProducts((prev) => [...prev, newProduct]);
      setVariants((prev) => [...prev, ...newVariants]);

      if (onProductAdd) onProductAdd(newProduct.productid);
    };

    const updateProductInTable = (
      updatedProduct,
      updatedVariants,
      deletedVariants = []
    ) => {
      setProducts((prev) =>
        prev.map((p) =>
          p.productid === updatedProduct.productid ? updatedProduct : p
        )
      );
      setVariants((prev) => {
        const toDelete = new Set(deletedVariants.map((v) => v.variantid));
        const remaining = prev.filter(
          (v) =>
            v.productid !== updatedProduct.productid ||
            (v.variantid && !toDelete.has(v.variantid))
        );
        return [...remaining, ...updatedVariants];
      });
    };

    // Pre-compute per-product variant lists so each ProductRow gets O(1) lookup
    const variantsByProduct = useMemo(() => {
      const map = new Map();
      for (const v of variants) {
        if (!map.has(v.productid)) map.set(v.productid, []);
        map.get(v.productid).push(v);
      }
      return map;
    }, [variants]);

    return (
      <div className="overflow-x-auto">
        <table className="product-table phone-cards">
          <thead>
            <tr>
              <th className="w-32 text-center">Product ID</th>
              <th className="w-40 text-center">Category</th>
              <th className="w-32 text-center">Fabric</th>
              <th className="w-24 text-center">Z Code</th>
              <th className="w-24 text-center">Retail Price</th>
              {isSuperAdmin && <th className="w-24 text-center">Markup (%)</th>}
              <th className="w-24 text-center">Max Discount Price</th>
              <th className="w-32 text-center">Sizes</th>
              <th className="w-32 text-center">Colors</th>
              <th className="w-64 text-center">Description</th>
              <th className="w-28 text-center">Total Stock</th>
              <th className="w-28 text-center">Actions</th>
            </tr>
            <tr className="phone-filters">
              <th>
                <FilterText
                  label="Product ID"
                  className={"text-center px-1.5"}
                  value={filters.productid}
                  onChange={(value) => setFilters({ ...filters, productid: value })}
                />
              </th>
              <th>
                <FilterText
                  label="Category"
                  className={"text-center px-1.5"}
                  value={filters.category}
                  onChange={(value) => setFilters({ ...filters, category: value })}
                />
              </th>
              <th>
                <FilterText
                  label="Fabric"
                  className={"text-center px-1.5"}
                  value={filters.fabric}
                  onChange={(value) => setFilters({ ...filters, fabric: value })}
                />
              </th>
              <th data-label="Z code price">
                <div className="flex flex-col gap-1">
                  <FilterNumber
                    label="Purchase price min"
                    placeholder="Min"
                    className={"text-center px-1.5"}
                    value={filters.purchaseMin}
                    onChange={(value) => setFilters({ ...filters, purchaseMin: value })}
                  />
                  <FilterNumber
                    label="Purchase price max"
                    placeholder="Max"
                    className={"text-center px-1.5"}
                    value={filters.purchaseMax}
                    onChange={(value) => setFilters({ ...filters, purchaseMax: value })}
                  />
                </div>
              </th>
              <th data-label="Retail price">
                <div className="flex flex-col gap-1">
                  <FilterNumber
                    label="Retail price min"
                    placeholder="Min"
                    className={"text-center px-1.5"}
                    value={filters.retailMin}
                    onChange={(value) => setFilters({ ...filters, retailMin: value })}
                  />
                  <FilterNumber
                    label="Retail price max"
                    placeholder="Max"
                    className={"text-center px-1.5"}
                    value={filters.retailMax}
                    onChange={(value) => setFilters({ ...filters, retailMax: value })}
                  />
                </div>
              </th>
              {isSuperAdmin && <th></th>}
              <th data-label="Max discount price">
                <div className="flex flex-col gap-1">
                  <FilterNumber
                    label="Max discount price min"
                    placeholder="Min"
                    className={"text-center px-1.5"}
                    value={filters.discountPriceMin}
                    onChange={(value) => setFilters({ ...filters, discountPriceMin: value })}
                  />
                  <FilterNumber
                    label="Max discount price max"
                    placeholder="Max"
                    className={"text-center px-1.5"}
                    value={filters.discountPriceMax}
                    onChange={(value) => setFilters({ ...filters, discountPriceMax: value })}
                  />
                </div>
              </th>
              <th>
                <FilterText
                  label="Size"
                  className={"text-center px-1.5"}
                  value={filters.size}
                  onChange={(value) => setFilters({ ...filters, size: value })}
                />
              </th>
              <th>
                <FilterText
                  label="Color"
                  className={"text-center px-1.5"}
                  value={filters.color}
                  onChange={(value) => setFilters({ ...filters, color: value })}
                />
              </th>
              <th>
                <FilterText
                  label="Description"
                  className={"text-center px-1.5"}
                  value={filters.description}
                  onChange={(value) => setFilters({ ...filters, description: value })}
                />
              </th>
              <th data-label="Total stock">
                <div className="flex flex-col gap-1">
                  <FilterNumber
                    label="Stock min"
                    placeholder="Min"
                    step={1}
                    min={0}
                    className={"text-center px-1.5"}
                    value={filters.stockMin}
                    onChange={(value) => setFilters({ ...filters, stockMin: value })}
                  />
                  <FilterNumber
                    label="Stock max"
                    placeholder="Max"
                    step={1}
                    min={0}
                    className={"text-center px-1.5"}
                    value={filters.stockMax}
                    onChange={(value) => setFilters({ ...filters, stockMax: value })}
                  />
                </div>
              </th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={12} className="text-center py-6">
                  <Loader2 className="h-5 w-5 mx-auto animate-spin text-muted-foreground" />
                </td>
              </tr>
            ) : (
              products.map((product) => (
                <ProductRow
                  key={product.productid}
                  product={product}
                  categories={categories}
                  variants={variantsByProduct.get(product.productid) || []}
                  onEdit={handleProductSave}
                  isSuperAdmin={isSuperAdmin}
                />
              ))
            )}
          </tbody>
        </table>
        <div className="flex justify-center items-center gap-2 py-4 flex-wrap text-sm text-gray-600">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage(0)}
            disabled={currentPage === 0}
          >
            First
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => Math.max(p - 1, 0))}
            disabled={currentPage === 0}
          >
            Previous
          </Button>
          <div className="flex items-center gap-2">
            <span>Page</span>
            <Input
              type="number"
              className="h-7 w-16 text-center text-sm"
              min={1}
              max={pageCount}
              value={inputPage}
              onChange={(e) => setInputPage(e.target.value)}
              onBlur={handlePageInput}
              onKeyDown={(e) => e.key === "Enter" && handlePageInput()}
            />
            <span>of {pageCount}</span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => p + 1)}
            disabled={currentPage + 1 >= pageCount}
          >
            Next
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage(pageCount - 1)}
            disabled={currentPage === pageCount - 1}
          >
            Last
          </Button>
        </div>
      </div>
    );
  }
);

export default ProductTable;
