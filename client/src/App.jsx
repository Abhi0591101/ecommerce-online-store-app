import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import CustomerHome from './pages/CustomerHome.jsx'
import AdminPanel from './pages/AdminPanel.jsx'
import SellerPanel from './pages/SellerPanel.jsx'
import SellerRegisterPage from './pages/SellerRegisterPage.jsx'
import RiderHub from './pages/RiderHub.jsx'
import RiderRegisterPage from './pages/RiderRegisterPage.jsx'
import FranchisePanel from './pages/FranchisePanel.jsx'
import FranchisePage from './pages/FranchisePage.jsx'
import CodapionRegistrationPage from './pages/CodapionRegistrationPage.jsx'
import LoginPage, { viewForRole } from './pages/LoginPage.jsx'
import SeoHead, {
  buildOrganizationJsonLd,
  buildWebSiteJsonLd
} from './components/SeoHead.jsx'
import SeoRuntime from './components/SeoRuntime.jsx'
import { pageTitle, SEO_DEFAULTS } from './seo/seoConfig.js'
import { useAuth } from './context/AuthContext.jsx'
import { usePlatform } from './context/PlatformContext.jsx'
import { syncUrlForView, viewFromLocation } from './utils/publicRoutes.js'

const LAST_PANEL_KEY = 'japto_last_panel_view'
/** Staff panels: Admin / Seller shop / Rider / Franchise (+ customer storefront separately) */
const STAFF_VIEWS = ['seller', 'superadmin', 'rider', 'franchise']

function normalizeView(view) {
  // Legacy deep-links → Admin Panel
  if (view === 'platform_ops' || view === 'admin' || view === 'store_admin') return 'superadmin'
  return view
}

function canAccessView(user, view) {
  if (!user) return false
  const v = normalizeView(view)
  if (v === 'superadmin') return user.role === 'superadmin'
  if (v === 'seller') return user.role === 'store_owner'
  if (v === 'rider') return user.role === 'driver' || user.role === 'superadmin'
  if (v === 'franchise') return user.role === 'franchise' || user.role === 'superadmin'
  return true
}

/** Only restore a saved panel if it belongs to this role */
function allowedPanelForRole(role, panelView) {
  const v = normalizeView(panelView)
  if (role === 'store_owner') return v === 'seller' ? v : null
  if (role === 'driver') return v === 'rider' ? v : null
  if (role === 'franchise') return v === 'franchise' ? v : null
  if (role === 'superadmin') return v === 'superadmin' ? v : null
  return null
}

function panelLabelFor(view, role) {
  const v = normalizeView(view)
  if (role === 'customer') return '👤 My Account'
  if (v === 'seller' || role === 'store_owner') return '🏪 Seller Panel'
  if (v === 'rider' || role === 'driver') return '🛵 Rider Hub'
  if (v === 'franchise' || role === 'franchise') return '🗺️ Franchise Panel'
  if (v === 'superadmin' || role === 'superadmin') return '👑 Admin Panel'
  return null
}

function readLastPanel() {
  try {
    return sessionStorage.getItem(LAST_PANEL_KEY) || ''
  } catch {
    return ''
  }
}

function writeLastPanel(v) {
  try {
    if (v) sessionStorage.setItem(LAST_PANEL_KEY, v)
  } catch {
    /* ignore */
  }
}

function clearLastPanel() {
  try {
    sessionStorage.removeItem(LAST_PANEL_KEY)
  } catch {
    /* ignore */
  }
}

function App() {
  const { view: rawView, setView, refreshAdminQueues, refreshCatalog } = usePlatform()
  const view = normalizeView(rawView)
  const { user, isAuthenticated, loading, logout } = useAuth()
  const [loginIntent, setLoginIntent] = useState('customer')
  const [lastPanel, setLastPanel] = useState(() => readLastPanel())

  const rememberPanel = useCallback((panelView) => {
    const v = normalizeView(panelView)
    if (STAFF_VIEWS.includes(v)) {
      writeLastPanel(v)
      setLastPanel(v)
    }
  }, [])

  const goStorefront = useCallback(() => {
    if (STAFF_VIEWS.includes(view)) {
      rememberPanel(view)
    }
    setView('customer')
  }, [setView, view, rememberPanel])

  // Deep links: /franchise , /seller-register (and legacy ?view=…)
  useEffect(() => {
    const deep = viewFromLocation()
    if (deep && deep !== view) setView(deep)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on first mount / external URL
  }, [setView])

  useEffect(() => {
    const onPop = () => {
      const deep = viewFromLocation()
      setView(deep || 'customer')
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [setView])

  const prevViewRef = useRef(view)
  useEffect(() => {
    if (view === 'franchise_page' || view === 'seller_register' || view === 'rider_register' || view === 'codapion_page') {
      syncUrlForView(view)
    } else if (
      view === 'customer' &&
      (prevViewRef.current === 'franchise_page' ||
        prevViewRef.current === 'seller_register' ||
        prevViewRef.current === 'rider_register' ||
        prevViewRef.current === 'codapion_page')
    ) {
      syncUrlForView('customer')
    }
    prevViewRef.current = view
  }, [view])

  const goDashboard = useCallback(() => {
    if (!user) return

    // Customer stays on storefront — My Account is handled inside CustomerHome
    if (user.role === 'customer') return

    const saved = allowedPanelForRole(user.role, lastPanel || readLastPanel())
    const next = saved || viewForRole(user.role)
    if (!next || next === 'customer') return
    rememberPanel(next)
    setView(next)
  }, [user, setView, lastPanel, rememberPanel])

  const openLogin = useCallback(
    (intent = 'customer') => {
      logout()
      clearLastPanel()
      setLastPanel('')
      setLoginIntent(intent)
      setView('login')
    },
    [logout, setView]
  )

  const handleLoginSuccess = useCallback(
    async (loggedInUser, nextView) => {
      const dest = nextView || viewForRole(loggedInUser?.role)

      // Customer must never inherit a previous Admin/Seller panel memory
      if (loggedInUser?.role === 'customer' || dest === 'customer') {
        clearLastPanel()
        setLastPanel('')
        setView('customer')
      } else {
        rememberPanel(dest)
        setView(dest)
      }

      try {
        if (loggedInUser?.role === 'superadmin') {
          await refreshAdminQueues()
        }
        await refreshCatalog?.()
      } catch {
        /* ignore */
      }
    },
    [refreshAdminQueues, refreshCatalog, setView, rememberPanel]
  )

  const handleLogout = useCallback(() => {
    logout()
    clearLastPanel()
    setLastPanel('')
    setView('customer')
  }, [logout, setView])

  useEffect(() => {
    if (STAFF_VIEWS.includes(view)) {
      rememberPanel(view)
    }
  }, [view, rememberPanel])

  // Migrate saved legacy admin views → Admin Panel
  useEffect(() => {
    if (rawView === 'platform_ops' || rawView === 'store_admin') {
      rememberPanel('superadmin')
      setView('superadmin')
    }
  }, [rawView, setView, rememberPanel])

  // If a customer is somehow on a staff view, send them home — never Admin login
  useEffect(() => {
    if (loading) return
    if (!isAuthenticated || !user) return
    if (user.role === 'customer' && STAFF_VIEWS.includes(view)) {
      clearLastPanel()
      setLastPanel('')
      setView('customer')
    }
  }, [loading, isAuthenticated, user, view, setView])

  // Staff views: unauthenticated → login, except Rider Hub (guest KYC registration).
  // Wrong-role authenticated users go to their own home.
  useEffect(() => {
    if (loading) return
    if (!STAFF_VIEWS.includes(view)) return

    if (!isAuthenticated || !user) {
      // Rider hub is public for delivery-partner applications (same idea as seller_register)
      if (view === 'rider') return
      const intent =
        view === 'franchise'
          ? 'franchise'
          : view === 'superadmin'
            ? 'superadmin'
            : 'store_owner'
      setLoginIntent(intent)
      setView('login')
      return
    }

    if (!canAccessView(user, view)) {
      const home = viewForRole(user.role)
      if (user.role === 'customer') {
        clearLastPanel()
        setLastPanel('')
      }
      setView(home === 'customer' ? 'customer' : home)
    }
  }, [loading, view, isAuthenticated, user, setView])

  const dashboardLabel = useMemo(() => {
    if (!user) return null
    if (user.role === 'customer') return '👤 My Account'
    const saved = allowedPanelForRole(user.role, lastPanel || readLastPanel())
    return panelLabelFor(saved || viewForRole(user.role), user.role)
  }, [user, lastPanel])

  const seoForView = useMemo(() => {
    if (view === 'seller_register') {
      return {
        title: pageTitle('Seller Registration'),
        description:
          'Register your store on Japto.in — reach local customers, accept online orders, and grow your kirana business.',
        path: '/seller-register',
        noindex: false
      }
    }
    if (view === 'franchise_page') {
      return {
        title: pageTitle('Franchise Enquiry'),
        description:
          'Apply for a Japto.in franchise — build a local online marketplace business in your city.',
        path: '/franchise',
        noindex: false
      }
    }
    if (STAFF_VIEWS.includes(view) || view === 'login') {
      return {
        title: pageTitle(view === 'login' ? 'Login' : 'Dashboard'),
        description: SEO_DEFAULTS.description,
        path: '/',
        noindex: true
      }
    }
    return {
      title: SEO_DEFAULTS.title,
      description: SEO_DEFAULTS.description,
      path: '/',
      noindex: false,
      jsonLd: [buildWebSiteJsonLd(), buildOrganizationJsonLd()]
    }
  }, [view])

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center text-sm font-bold text-slate-500">
        Loading…
      </div>
    )
  }

  if (view === 'seller_register') {
    return (
      <>
        <SeoHead {...seoForView} />
        <SellerRegisterPage
          onBackToLogin={() => {
            setLoginIntent('store_owner')
            setView('login')
          }}
          onSuccess={() => {
            setLoginIntent('store_owner')
            setView('login')
          }}
        />
      </>
    )
  }

  if (view === 'rider_register') {
    return (
      <>
        <SeoHead
          title={pageTitle('Delivery Partner Registration')}
          description="Register as a Japto.in delivery partner — submit KYC and vehicle documents for Admin approval."
          path="/rider-register"
          noindex={false}
        />
        <RiderRegisterPage
          onBackToLogin={() => {
            setLoginIntent('driver')
            setView('login')
          }}
        />
      </>
    )
  }

  if (view === 'franchise_page') {
    return (
      <>
        <SeoHead
          title={pageTitle('Franchise Enquiry')}
          description="Apply for a Japto.in franchise — build a local online marketplace business in your city."
          path="/franchise"
        />
        <FranchisePage
          onBack={goStorefront}
          onOpenLogin={() => openLogin('franchise')}
        />
      </>
    )
  }

  if (view === 'codapion_page') {
    return (
      <>
        <SeoHead
          title={pageTitle('Codapion Registration Form')}
          description="Codapion Technologies website and web application registration form."
          path="/codapion-registration"
        />
        <CodapionRegistrationPage
          onBack={goStorefront}
          onOpenFranchise={() => setView('franchise_page')}
        />
      </>
    )
  }

  if (view === 'login') {
    return (
      <>
        <SeoHead {...seoForView} />
        <LoginPage
          key={loginIntent}
          initialRole={loginIntent}
          onSuccess={handleLoginSuccess}
          onBackToStore={goStorefront}
          onSellerRegister={() => setView('seller_register')}
          onRiderRegister={() => setView('rider_register')}
          onFranchiseRegister={() => setView('franchise_page')}
        />
      </>
    )
  }

  if (view === 'seller' && isAuthenticated && user?.role === 'store_owner') {
    return (
      <>
        <SeoHead {...seoForView} />
        <SellerPanel key="seller" onNavigateCustomer={goStorefront} onLogout={handleLogout} />
      </>
    )
  }

  if (view === 'superadmin' && isAuthenticated && canAccessView(user, view)) {
    return (
      <>
        <SeoHead {...seoForView} />
        <AdminPanel
          key="superadmin"
          onNavigateCustomer={goStorefront}
          onLogout={handleLogout}
        />
      </>
    )
  }

  // Rider hub: logged-in partners see panel; guests use KYC registration page
  if (view === 'rider') {
    if (isAuthenticated && canAccessView(user, view)) {
      return (
        <>
          <SeoHead {...seoForView} />
          <RiderHub
            key="rider"
            onNavigateCustomer={goStorefront}
            onNavigateAdmin={() => openLogin('store_owner')}
            onLogout={handleLogout}
          />
        </>
      )
    }
    return (
      <>
        <SeoHead
          title={pageTitle('Delivery Partner Registration')}
          description="Register as a Japto.in delivery partner — submit KYC and vehicle documents for Admin approval."
          path="/rider-register"
          noindex={false}
        />
        <RiderRegisterPage
          onBackToLogin={() => {
            setLoginIntent('driver')
            setView('login')
          }}
        />
      </>
    )
  }

  if (view === 'franchise' && isAuthenticated && canAccessView(user, view)) {
    return (
      <>
        <SeoHead {...seoForView} />
        <FranchisePanel
          key="franchise"
          onNavigateCustomer={goStorefront}
          onLogout={handleLogout}
        />
      </>
    )
  }

  return (
    <>
      <SeoRuntime />
      <CustomerHome
        onOpenLogin={openLogin}
        onLogout={handleLogout}
        onGoDashboard={goDashboard}
        dashboardLabel={dashboardLabel}
        onOpenFranchise={() => setView('franchise_page')}
        onOpenCodapion={() => setView('codapion_page')}
      />
    </>
  )
}

export default App
