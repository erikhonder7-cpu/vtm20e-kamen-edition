// module/data/models.mjs
// Точка входа моделей данных (TypeDataModel, Foundry v14).
// Разнесено по подмодулям: models/shared.mjs (база и поля), models/actors.mjs (актёры), models/items.mjs (предметы).

import {
  VampireData, GhoulData, CreatureData, SpiritData, MortalData, DemonData,
  MageData, HunterData, WerewolfData, WraithData, ChangelingData, CoterieData, DomainData
} from "./models/actors.mjs";
import {
  DisciplineData, LoreData, BloodPathData, RitualData, DemonRitualData, WonderData, RelicData,
  InvestmentData, LorePowerData, PowerData, BackgroundData, MeritData, DerangementData,
  WeaponData, ArmorData, GearData
} from "./models/items.mjs";

export {
  VampireData, GhoulData, CreatureData, SpiritData, MortalData, DemonData,
  MageData, HunterData, WerewolfData, WraithData, ChangelingData, CoterieData, DomainData,
  DisciplineData, LoreData, BloodPathData, RitualData, DemonRitualData, WonderData, RelicData,
  InvestmentData, LorePowerData, PowerData, BackgroundData, MeritData, DerangementData,
  WeaponData, ArmorData, GearData
};

export function registerDataModels() {
  Object.assign(CONFIG.Actor.dataModels, {
    vampire: VampireData, ghoul: GhoulData, mortal: MortalData, creature: CreatureData, spirit: SpiritData,
    demon: DemonData, hunter: HunterData, mage: MageData, werewolf: WerewolfData,
    wraith: WraithData, changeling: ChangelingData, coterie: CoterieData, domain: DomainData
  });
  Object.assign(CONFIG.Item.dataModels, {
    discipline: DisciplineData, lore: LoreData, lorePower: LorePowerData, thaumPath: BloodPathData, ritual: RitualData, power: PowerData,
    background: BackgroundData, merit: MeritData, flaw: MeritData, derangement: DerangementData,
    weapon: WeaponData, armor: ArmorData, gear: GearData, demonRitual: DemonRitualData, relic: RelicData, investment: InvestmentData, wonder: WonderData
  });
}
