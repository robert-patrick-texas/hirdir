import { useEffect } from "react";
import { Route, Routes } from "react-router";
import { AuthGate } from "./auth";
import { LeaveQuestion } from "./components/Closing";
import { PageRouter } from "./components/Leaving";
import { Shell } from "./components/Shell";
import { routerBasename } from "./lib/base";
import { part, retriedPart } from "./lib/fault";
import { About } from "./pages/About";
import { Home } from "./pages/Home";
import { AdminStart, NotFound, RequireRole } from "./pages/Misc";

// The sign-in page and the first page are in the file the browser loads first. Every
// other page is a file of its own, so that signing in never waits for the grid. 0.9.7: a
// file that cannot be fetched, as where a release installed meanwhile has taken the old
// one away, is said as such where the page would stand (P-230), and is fetched again the
// next time the page is opened, once a move has cleared the fault.
const pages = {
  agreements: part(() => import("./pages/Agreements")),
  audit: part(() => import("./pages/Audit")),
  capacity: part(() => import("./pages/Capacity")),
  catalog: part(() => import("./pages/Catalog")),
  choices: part(() => import("./pages/Choices")),
  contacts: part(() => import("./pages/Contacts")),
  contracts: part(() => import("./pages/Contracts")),
  deviceGroups: part(() => import("./pages/DeviceGroups")),
  geography: part(() => import("./pages/Geography")),
  groups: part(() => import("./pages/Groups")),
  import: part(() => import("./pages/Import")),
  itemDetail: part(() => import("./pages/ItemDetail")),
  items: part(() => import("./pages/Items")),
  lifecycleReports: part(() => import("./pages/LifecycleReports")),
  lifecycleRules: part(() => import("./pages/LifecycleRules")),
  networks: part(() => import("./pages/Networks")),
  operators: part(() => import("./pages/Operators")),
  owners: part(() => import("./pages/Owners")),
  purchases: part(() => import("./pages/Purchases")),
  // 0.7.0: the renewal worklist (D-178).
  renewals: part(() => import("./pages/Renewals")),
  reports: part(() => import("./pages/Reports")),
  roles: part(() => import("./pages/Roles")),
  scoreboard: part(() => import("./pages/Scoreboard")),
  settings: part(() => import("./pages/Settings")),
  systems: part(() => import("./pages/Systems")),
  tags: part(() => import("./pages/Tags")),
  userDetail: part(() => import("./pages/UserDetail")),
  users: part(() => import("./pages/Users")),
  vendors: part(() => import("./pages/Vendors")),
  // 0.8.0: circuits and circuit groups (P-145 to P-154).
  circuits: part(() => import("./pages/Circuits")),
  circuitGroups: part(() => import("./pages/CircuitGroups")),
  // 0.8.0, web lane B: the report of what circuits cost (P-151).
  circuitCosts: part(() => import("./pages/CircuitCosts")),
  // End of 0.8.0, web lane B.
  // 0.9.0: every reference, Admin › Files (P-162).
  files: part(() => import("./pages/Files")),
  // 0.9.14: a person's own profile (P-289).
  profile: part(() => import("./pages/Profile")),
};

const AgreementDetail = retriedPart(() =>
  pages.agreements().then((page) => ({ default: page.AgreementDetail })),
);
const Agreements = retriedPart(() =>
  pages.agreements().then((page) => ({ default: page.Agreements })),
);
const AllAddresses = retriedPart(() =>
  pages.networks().then((page) => ({ default: page.AllAddresses })),
);
const Capacity = retriedPart(() => pages.capacity().then((page) => ({ default: page.Capacity })));
const CapacityLineDetail = retriedPart(() =>
  pages.capacity().then((page) => ({ default: page.CapacityLineDetail })),
);
const ContractDetail = retriedPart(() =>
  pages.contracts().then((page) => ({ default: page.ContractDetail })),
);
const Contracts = retriedPart(() =>
  pages.contracts().then((page) => ({ default: page.Contracts })),
);
const CoverageReport = retriedPart(() =>
  pages.lifecycleReports().then((page) => ({ default: page.CoverageReport })),
);
const EndOfLifeReport = retriedPart(() =>
  pages.lifecycleReports().then((page) => ({ default: page.EndOfLifeReport })),
);
const PurchaseDetail = retriedPart(() =>
  pages.purchases().then((page) => ({ default: page.PurchaseDetail })),
);
const PurchaseLines = retriedPart(() =>
  pages.purchases().then((page) => ({ default: page.PurchaseLines })),
);
const Purchases = retriedPart(() =>
  pages.purchases().then((page) => ({ default: page.Purchases })),
);
// 0.7.0: the renewal worklist, under Contracts (D-178).
const Renewals = retriedPart(() => pages.renewals().then((page) => ({ default: page.Renewals })));
const Replacements = retriedPart(() =>
  pages.lifecycleReports().then((page) => ({ default: page.Replacements })),
);
const SystemDetail = retriedPart(() =>
  pages.systems().then((page) => ({ default: page.SystemDetail })),
);
const Systems = retriedPart(() => pages.systems().then((page) => ({ default: page.Systems })));
const Audit = retriedPart(() => pages.audit().then((page) => ({ default: page.Audit })));
const Catalog = retriedPart(() => pages.catalog().then((page) => ({ default: page.Catalog })));
const CatalogEntryDetail = retriedPart(() =>
  pages.catalog().then((page) => ({ default: page.CatalogEntryDetail })),
);
const Choices = retriedPart(() => pages.choices().then((page) => ({ default: page.Choices })));
const ContactDetail = retriedPart(() =>
  pages.contacts().then((page) => ({ default: page.ContactDetail })),
);
const Contacts = retriedPart(() => pages.contacts().then((page) => ({ default: page.Contacts })));
const DeviceGroupDetail = retriedPart(() =>
  pages.deviceGroups().then((page) => ({ default: page.DeviceGroupDetail })),
);
const DeviceGroups = retriedPart(() =>
  pages.deviceGroups().then((page) => ({ default: page.DeviceGroups })),
);
const Geography = retriedPart(() =>
  pages.geography().then((page) => ({ default: page.Geography })),
);
const Duplicates = retriedPart(() =>
  pages.reports().then((page) => ({ default: page.Duplicates })),
);
const GroupDetail = retriedPart(() =>
  pages.groups().then((page) => ({ default: page.GroupDetail })),
);
const Groups = retriedPart(() => pages.groups().then((page) => ({ default: page.Groups })));
const Import = retriedPart(() => pages.import().then((page) => ({ default: page.Import })));
const ItemDetail = retriedPart(() =>
  pages.itemDetail().then((page) => ({ default: page.ItemDetail })),
);
const Items = retriedPart(() => pages.items().then((page) => ({ default: page.Items })));
const LifecycleRules = retriedPart(() =>
  pages.lifecycleRules().then((page) => ({ default: page.LifecycleRules })),
);
const ManagementReport = retriedPart(() =>
  pages.reports().then((page) => ({ default: page.ManagementReport })),
);
const Networks = retriedPart(() => pages.networks().then((page) => ({ default: page.Networks })));
const OperatorDetail = retriedPart(() =>
  pages.operators().then((page) => ({ default: page.OperatorDetail })),
);
const Operators = retriedPart(() =>
  pages.operators().then((page) => ({ default: page.Operators })),
);
const OwnerDetail = retriedPart(() =>
  pages.owners().then((page) => ({ default: page.OwnerDetail })),
);
const Owners = retriedPart(() => pages.owners().then((page) => ({ default: page.Owners })));
const Scoreboard = retriedPart(() =>
  pages.scoreboard().then((page) => ({ default: page.Scoreboard })),
);
const Roles = retriedPart(() => pages.roles().then((page) => ({ default: page.Roles })));
const Summary = retriedPart(() => pages.reports().then((page) => ({ default: page.Summary })));
const Settings = retriedPart(() => pages.settings().then((page) => ({ default: page.Settings })));
const Tags = retriedPart(() => pages.tags().then((page) => ({ default: page.Tags })));
const UserDetail = retriedPart(() =>
  pages.userDetail().then((page) => ({ default: page.UserDetail })),
);
const Users = retriedPart(() => pages.users().then((page) => ({ default: page.Users })));
const VendorDetail = retriedPart(() =>
  pages.vendors().then((page) => ({ default: page.VendorDetail })),
);
const Vendors = retriedPart(() => pages.vendors().then((page) => ({ default: page.Vendors })));
// 0.8.0: circuits and circuit groups (P-145 to P-154).
const Circuits = retriedPart(() => pages.circuits().then((page) => ({ default: page.Circuits })));
const CircuitDetail = retriedPart(() =>
  pages.circuits().then((page) => ({ default: page.CircuitDetail })),
);
const CircuitGroups = retriedPart(() =>
  pages.circuitGroups().then((page) => ({ default: page.CircuitGroups })),
);
const CircuitGroupDetail = retriedPart(() =>
  pages.circuitGroups().then((page) => ({ default: page.CircuitGroupDetail })),
);
// 0.8.0, web lane B: the report of what circuits cost (P-151).
const CircuitCostsReport = retriedPart(() =>
  pages.circuitCosts().then((page) => ({ default: page.CircuitCostsReport })),
);
// End of 0.8.0, web lane B.
// 0.9.0: every reference, Admin › Files (P-162).
const Files = retriedPart(() => pages.files().then((page) => ({ default: page.Files })));
// 0.9.14: a person's own profile, for every role (P-289).
const Profile = retriedPart(() => pages.profile().then((page) => ({ default: page.Profile })));

// How long after the first page is shown the other pages are fetched, in milliseconds.
const WARM_AFTER = 400;

/**
 * Fetch every other page while the reader looks at the first one, so that opening the
 * grid, or anything else, does not wait for its code. A page that could not be fetched
 * ahead is fetched again when it is opened, and says so then if it still cannot be.
 */
function Warm() {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const load of Object.values(pages)) load().catch(() => undefined);
    }, WARM_AFTER);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}

/**
 * The whole page. The router's base is the URL prefix the server wrote into the <base>
 * tag, so the same build works at `/` and under any prefix.
 */
export function App() {
  return (
    <PageRouter basename={routerBasename(document.baseURI)}>
      <LeaveQuestion />
      <AuthGate>
        <Warm />
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Home />} />
            <Route
              path="audit"
              element={
                <RequireRole needs="viewer">
                  <Audit />
                </RequireRole>
              }
            />
            <Route
              path="items"
              element={
                <RequireRole needs="viewer">
                  <Items />
                </RequireRole>
              }
            />
            <Route
              path="items/:hid"
              element={
                <RequireRole needs="viewer">
                  <ItemDetail />
                </RequireRole>
              }
            />
            <Route
              path="groups"
              element={
                <RequireRole needs="viewer">
                  <DeviceGroups />
                </RequireRole>
              }
            />
            <Route
              path="groups/:hid"
              element={
                <RequireRole needs="viewer">
                  <DeviceGroupDetail />
                </RequireRole>
              }
            />
            {/* 0.8.0: circuits and circuit groups (P-145 to P-154). */}
            <Route
              path="circuits"
              element={
                <RequireRole needs="viewer">
                  <Circuits />
                </RequireRole>
              }
            />
            <Route
              path="circuits/:hid"
              element={
                <RequireRole needs="viewer">
                  <CircuitDetail />
                </RequireRole>
              }
            />
            <Route
              path="circuit-groups"
              element={
                <RequireRole needs="viewer">
                  <CircuitGroups />
                </RequireRole>
              }
            />
            <Route
              path="circuit-groups/:hid"
              element={
                <RequireRole needs="viewer">
                  <CircuitGroupDetail />
                </RequireRole>
              }
            />
            <Route
              path="addresses"
              element={
                <RequireRole needs="viewer">
                  <AllAddresses />
                </RequireRole>
              }
            />
            <Route
              path="geography/:level?/:hid?"
              element={
                <RequireRole needs="viewer">
                  <Geography />
                </RequireRole>
              }
            />
            <Route
              path="contacts"
              element={
                <RequireRole needs="viewer">
                  <Contacts />
                </RequireRole>
              }
            />
            <Route
              path="contacts/:hid"
              element={
                <RequireRole needs="viewer">
                  <ContactDetail />
                </RequireRole>
              }
            />
            <Route
              path="networks"
              element={
                <RequireRole needs="viewer">
                  <Networks />
                </RequireRole>
              }
            />
            <Route
              path="reports"
              element={
                <RequireRole needs="viewer">
                  <Summary />
                </RequireRole>
              }
            />
            <Route
              path="reports/scoreboard"
              element={
                <RequireRole needs="viewer">
                  <Scoreboard />
                </RequireRole>
              }
            />
            <Route
              path="reports/management"
              element={
                <RequireRole needs="viewer">
                  <ManagementReport />
                </RequireRole>
              }
            />
            <Route
              path="reports/duplicates"
              element={
                <RequireRole needs="viewer">
                  <Duplicates />
                </RequireRole>
              }
            />
            <Route
              path="reports/coverage"
              element={
                <RequireRole needs="viewer">
                  <CoverageReport />
                </RequireRole>
              }
            />
            <Route
              path="reports/end-of-life"
              element={
                <RequireRole needs="viewer">
                  <EndOfLifeReport />
                </RequireRole>
              }
            />
            <Route
              path="reports/replacements"
              element={
                <RequireRole needs="viewer">
                  <Replacements />
                </RequireRole>
              }
            />
            {/* 0.8.0, web lane B: the report of what circuits cost (P-151). */}
            <Route
              path="reports/circuit-costs"
              element={
                <RequireRole needs="viewer">
                  <CircuitCostsReport />
                </RequireRole>
              }
            />
            {/* End of 0.8.0, web lane B. */}
            <Route
              path="contracts"
              element={
                <RequireRole needs="viewer">
                  <Contracts />
                </RequireRole>
              }
            />
            {/* 0.7.0: the renewal worklist, under Contracts (D-178). */}
            <Route
              path="contracts/renewals"
              element={
                <RequireRole needs="viewer">
                  <Renewals />
                </RequireRole>
              }
            />
            <Route
              path="contracts/:hid"
              element={
                <RequireRole needs="viewer">
                  <ContractDetail />
                </RequireRole>
              }
            />
            <Route
              path="agreements"
              element={
                <RequireRole needs="viewer">
                  <Agreements />
                </RequireRole>
              }
            />
            <Route
              path="agreements/:hid"
              element={
                <RequireRole needs="viewer">
                  <AgreementDetail />
                </RequireRole>
              }
            />
            <Route
              path="purchases"
              element={
                <RequireRole needs="viewer">
                  <Purchases />
                </RequireRole>
              }
            />
            <Route
              path="purchases/lines"
              element={
                <RequireRole needs="viewer">
                  <PurchaseLines />
                </RequireRole>
              }
            />
            <Route
              path="purchases/:hid"
              element={
                <RequireRole needs="viewer">
                  <PurchaseDetail />
                </RequireRole>
              }
            />
            <Route
              path="systems"
              element={
                <RequireRole needs="viewer">
                  <Systems />
                </RequireRole>
              }
            />
            <Route
              path="systems/:hid"
              element={
                <RequireRole needs="viewer">
                  <SystemDetail />
                </RequireRole>
              }
            />
            <Route
              path="capacity"
              element={
                <RequireRole needs="viewer">
                  <Capacity />
                </RequireRole>
              }
            />
            <Route
              path="capacity/:hid"
              element={
                <RequireRole needs="viewer">
                  <CapacityLineDetail />
                </RequireRole>
              }
            />
            <Route
              path="catalog"
              element={
                <RequireRole needs="viewer">
                  <Catalog />
                </RequireRole>
              }
            />
            <Route
              path="catalog/:hid"
              element={
                <RequireRole needs="viewer">
                  <CatalogEntryDetail />
                </RequireRole>
              }
            />
            <Route
              path="vendors"
              element={
                <RequireRole needs="viewer">
                  <Vendors />
                </RequireRole>
              }
            />
            <Route
              path="vendors/:hid"
              element={
                <RequireRole needs="viewer">
                  <VendorDetail />
                </RequireRole>
              }
            />
            <Route
              path="operators"
              element={
                <RequireRole needs="viewer">
                  <Operators />
                </RequireRole>
              }
            />
            <Route
              path="operators/:hid"
              element={
                <RequireRole needs="viewer">
                  <OperatorDetail />
                </RequireRole>
              }
            />
            <Route
              path="owners"
              element={
                <RequireRole needs="viewer">
                  <Owners />
                </RequireRole>
              }
            />
            <Route
              path="owners/:hid"
              element={
                <RequireRole needs="viewer">
                  <OwnerDetail />
                </RequireRole>
              }
            />
            <Route
              path="import/:hid?"
              element={
                <RequireRole needs="viewer">
                  <Import />
                </RequireRole>
              }
            />
            <Route
              path="admin"
              element={
                <RequireRole needs="viewer">
                  <AdminStart />
                </RequireRole>
              }
            />
            <Route
              path="admin/users"
              element={
                <RequireRole needs="admin">
                  <Users />
                </RequireRole>
              }
            />
            <Route
              path="admin/users/:hid"
              element={
                <RequireRole needs="admin">
                  <UserDetail />
                </RequireRole>
              }
            />
            <Route
              path="admin/groups"
              element={
                <RequireRole needs="admin">
                  <Groups />
                </RequireRole>
              }
            />
            <Route
              path="admin/groups/:hid"
              element={
                <RequireRole needs="admin">
                  <GroupDetail />
                </RequireRole>
              }
            />
            <Route
              path="admin/roles"
              element={
                <RequireRole needs="admin">
                  <Roles />
                </RequireRole>
              }
            />
            <Route
              path="admin/settings"
              element={
                <RequireRole needs="admin">
                  <Settings />
                </RequireRole>
              }
            />
            <Route
              path="admin/choices"
              element={
                <RequireRole needs="viewer">
                  <Choices />
                </RequireRole>
              }
            />
            <Route
              path="admin/lifecycle-rules"
              element={
                <RequireRole needs="viewer">
                  <LifecycleRules />
                </RequireRole>
              }
            />
            <Route
              path="admin/tags"
              element={
                <RequireRole needs="viewer">
                  <Tags />
                </RequireRole>
              }
            />
            {/* 0.9.0: every reference, for every role to read (P-162, D-60). */}
            <Route
              path="admin/files"
              element={
                <RequireRole needs="viewer">
                  <Files />
                </RequireRole>
              }
            />
            {/* 0.9.14: a person's own profile, whatever their role (P-289). */}
            <Route path="profile" element={<Profile />} />
            <Route path="about" element={<About />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </AuthGate>
    </PageRouter>
  );
}
