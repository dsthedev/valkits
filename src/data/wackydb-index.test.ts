import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  buildWackyDbCatalog,
  fingerprintWackyDbSourceFiles,
  readWackyDbSourceFiles,
} from "./build-wackydb-catalog"
import { createWackyDbDataAccess } from "./wackydb-catalog"
import { indexWackyDbFiles } from "./wackydb-index"
import { getItemGoalCapabilities } from "../domain/item-goal-capabilities"
import { stationUpgradePaths } from "../domain/station-upgrade-paths"

describe("WackyDatabase index", () => {
  it("indexes the full current export with stable diagnostics and lookup", async () => {
    const sourcePath = fileURLToPath(
      new URL("../../public/data/wackydb/", import.meta.url),
    )
    const sourceFiles = await readWackyDbSourceFiles(sourcePath)
    const firstFingerprint = fingerprintWackyDbSourceFiles([
      ...sourceFiles.items,
      ...sourceFiles.recipes,
      ...sourceFiles.pieces,
    ])
    const secondFingerprint = fingerprintWackyDbSourceFiles([
      ...sourceFiles.recipes,
      ...sourceFiles.pieces,
      ...sourceFiles.items,
    ])
    const { catalog, itemCount, recipeCount, pieceCount } =
      await buildWackyDbCatalog(sourcePath)
    const dataAccess = createWackyDbDataAccess(catalog)

    expect(sourceFiles.items.length).toBeGreaterThan(1000)
    expect(sourceFiles.recipes.length).toBeGreaterThan(400)
    expect(sourceFiles.pieces.length).toBeGreaterThan(300)
    expect(itemCount).toBeGreaterThan(1000)
    expect(recipeCount).toBeGreaterThan(300)
    expect(pieceCount).toBeGreaterThan(300)
    expect(firstFingerprint).toBe(secondFingerprint)
    expect(catalog.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(dataAccess.getItem("ArmorBronzeChest")?.nameToken).toBe(
      "$item_chest_bronze",
    )
    expect(dataAccess.getStationPiece("$piece_workbench")?.prefab).toBe(
      "piece_workbench",
    )
    expect(
      dataAccess
        .getStationUpgrades("piece_workbench")
        .map((piece) => piece.upgradeLevel),
    ).toEqual([2, 3, 4, 5])
    expect(
      dataAccess
        .getStationUpgrades("piece_cauldron")
        .find((piece) => piece.prefab === "cauldron_ext1_spice")
        ?.upgradeLevel,
    ).toBe(2)
    for (const [stationPrefab, stationPath] of Object.entries(stationUpgradePaths)) {
      for (const upgrade of stationPath.upgrades) {
        expect(dataAccess.getPiece(upgrade.prefab)).toMatchObject({
          prefab: upgrade.prefab,
          isUpgrade: true,
          upgradeStationPrefab: stationPrefab,
          upgradeLevel: upgrade.level,
        })
      }
    }
    expect(dataAccess.getRecipes("BlackSoup")).toContainEqual(
      expect.objectContaining({
        craftingStation: "$piece_cauldron",
        minStationLevel: 2,
      }),
    )
    expect(dataAccess.getRecipes("MeatPlatterUncooked")).toContainEqual(
      expect.objectContaining({
        craftingStation: "$piece_preptable",
        requirements: expect.arrayContaining([
          expect.objectContaining({ prefab: "BugMeat", amount: 1 }),
        ]),
      }),
    )
    expect(dataAccess.getRecipes("MagicallyStuffedShroomUncooked")).toContainEqual(
      expect.objectContaining({ craftingStation: "$piece_preptable" }),
    )
    expect(dataAccess.getRecipes("BreadDough")).toContainEqual(
      expect.objectContaining({
        requirements: expect.arrayContaining([
          expect.objectContaining({ prefab: "BarleyFlour" }),
        ]),
      }),
    )
    expect(dataAccess.getRecipes("FeastMeadows")).not.toHaveLength(0)
    expect(
      catalog.diagnostics.filter(
        (diagnostic) =>
          diagnostic.sourcePath === "recipes/Recipe_Recipe_MeatPlatter.yml" ||
          diagnostic.sourcePath ===
            "recipes/Recipe_Recipe_MagicallyStuffedShroom.yml",
      ),
    ).toEqual([])
    expect(
      getItemGoalCapabilities(dataAccess.getItem("ArmorBronzeChest")!),
    ).toEqual({ quantity: false, maxQuality: 4 })
    expect(
      getItemGoalCapabilities(dataAccess.getItem("ArrowIron")!),
    ).toEqual({ quantity: true, maxQuality: null })
    expect(
      dataAccess.searchItems("bronze chest").map((item) => item.prefab),
    ).toContain("ArmorBronzeChest")
    const deerHideMatches = dataAccess.searchItems("deer hide")
    expect(deerHideMatches.map((item) => item.prefab)).toContain(
      "ArmorBronzeChest",
    )
    expect(
      deerHideMatches.findIndex((item) => item.prefab === "DeerHide"),
    ).toBeLessThan(
      deerHideMatches.findIndex((item) => item.prefab === "ArmorBronzeChest"),
    )
    expect(dataAccess.searchItems("no-such-prefab")).toHaveLength(0)
    expect(
      dataAccess
        .getRecipes("ArmorBronzeChest")[0]
        ?.requirements.some((requirement) => requirement.prefab === "Upgrader1Armor"),
    ).toBe(true)

    const dataAccessWithoutUpgraders = createWackyDbDataAccess(catalog, {
      hideUpgraderItems: true,
    })
    expect(dataAccessWithoutUpgraders.getItem("Upgrader1Armor")).toBeUndefined()
    expect(dataAccessWithoutUpgraders.searchItems("Upgrader1Armor")).toEqual([])
    expect(
      dataAccessWithoutUpgraders
        .getRecipes("ArmorBronzeChest")[0]
        ?.requirements.some((requirement) => requirement.prefab === "Upgrader1Armor"),
    ).toBe(false)
    expect(catalog.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unresolved-recipe-result",
          sourcePath: "recipes/Recipe_Recipe_Fish1.yml",
        }),
      ]),
    )
  }, 15_000)

  it("keeps a Recipe_-named record off conversion inputs that other recipes craft", () => {
    const itemFiles = [
      { path: "items/pie.yml", contents: "name: Pie\nm_name: $item_pie\n" },
      {
        path: "items/pie_uncooked.yml",
        contents: "name: PieUncooked\nm_name: $item_pie_uncooked\n",
      },
      { path: "items/dough.yml", contents: "name: Dough\nm_name: $item_dough\n" },
    ]
    const recipeFiles = [
      {
        path: "recipes/Recipe_PieUncooked.yml",
        contents: "name: PieUncooked\namount: 1\nreqs:\n- Dough:1:0:False\n",
      },
      {
        path: "recipes/Recipe_Recipe_Pie.yml",
        contents: "name: Recipe_Pie\namount: 1\nreqs:\n- Dough:2:0:False\n",
      },
    ]
    const pieceFiles = [
      {
        path: "pieces/Piece_oven.yml",
        contents: `name: oven
m_name: $piece_oven
build: []
cookingStationData:
  cookConversion:
  - FromName: PieUncooked
    ToName: Pie
    CookTime: 10
    Remove: false
`,
      },
    ]

    const index = indexWackyDbFiles(itemFiles, recipeFiles, pieceFiles)

    // PieUncooked is claimed by its own recipe, so Recipe_Pie maps to Pie itself.
    expect(
      index.recipesByResultPrefab.get("PieUncooked"),
    ).toHaveLength(1)
    expect(index.recipesByResultPrefab.get("Pie")).toContainEqual(
      expect.objectContaining({
        resultPrefab: "Pie",
        requirements: [
          expect.objectContaining({ prefab: "Dough", amount: 2 }),
        ],
      }),
    )
    expect(
      index.diagnostics.filter(
        (diagnostic) => diagnostic.code === "unresolved-recipe-result",
      ),
    ).toEqual([])
  })

  it("reports duplicate item prefabs and keeps the first file deterministically", () => {
    const index = indexWackyDbFiles(
      [
        {
          path: "items/a.yml",
          contents: "name: Acorn\nm_name: $item_oakseeds\n",
        },
        {
          path: "items/b.yml",
          contents: "name: Acorn\nm_name: $item_duplicate\n",
        },
      ],
      [],
    )

    expect(index.items).toHaveLength(1)
    expect(index.items[0]?.nameToken).toBe("$item_oakseeds")
    expect(index.diagnostics[0]?.code).toBe("duplicate-item-prefab")
  })
})