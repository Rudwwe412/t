// Main application initialization and utility functions
class App {
    constructor() {
        this.initialized = false;
        this.init();
    }

    // Initialize the application
    init() {
        if (this.initialized) return;

        console.log('Initializing TechMarket app...');

        // Wait for DOM to be ready
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => this.onDOMReady());
        } else {
            this.onDOMReady();
        }

        this.initialized = true;
    }

    // Called when DOM is ready
    onDOMReady() {
        this.setupGlobalEventListeners();
        this.setupScrollEffects();
        this.checkInitialAuth();
        this.setupKeyboardShortcuts();
        this.loadPopularCategories();

        console.log('TechMarket app initialized successfully');
    }

    // Setup global event listeners
    setupGlobalEventListeners() {
        // Handle online/offline status
        window.addEventListener('online', this.handleOnline.bind(this));
        window.addEventListener('offline', this.handleOffline.bind(this));

        // Handle visibility change (tab focus/blur)
        document.addEventListener('visibilitychange', this.handleVisibilityChange.bind(this));

        // Handle window resize
        window.addEventListener('resize', window.apiUtils.throttle(this.handleResize.bind(this), 250));

        // Handle back button
        window.addEventListener('popstate', this.handlePopState.bind(this));
    }

    // Setup scroll effects
    setupScrollEffects() {
        // Smooth scroll for anchor links
        document.addEventListener('click', (e) => {
            const target = e.target.closest('a[href^="#"]');
            if (target) {
                e.preventDefault();
                const href = target.getAttribute('href');
                const element = document.querySelector(href);
                if (element) {
                    element.scrollIntoView({ behavior: 'smooth' });
                }
            }
        });

        // Header scroll effect
        let lastScrollY = window.scrollY;
        const getHeader = () => document.querySelector('.header');

        const handleScroll = window.apiUtils.throttle(() => {
            const currentScrollY = window.scrollY;
            const header = getHeader();

            if (header) {
                if (currentScrollY > 100) {
                    header.style.boxShadow = '0 2px 20px rgba(0, 0, 0, 0.15)';
                } else {
                    header.style.boxShadow = '0 2px 20px rgba(0, 0, 0, 0.1)';
                }
            }

            lastScrollY = currentScrollY;
        }, 16);

        window.addEventListener('scroll', handleScroll);
    }

    // Check initial authentication state
    checkInitialAuth() {
        // This is handled by AuthManager, but we can add additional logic here
        console.log('Checking authentication state...');
    }

    // Setup keyboard shortcuts
    setupKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            // Ctrl/Cmd + K for search focus
            if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
                e.preventDefault();
                const searchInput = document.getElementById('searchInput');
                if (searchInput) {
                    searchInput.focus();
                    searchInput.select();
                }
            }

            // Ctrl/Cmd + B for cart toggle
            if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
                e.preventDefault();
                window.cart.toggle();
            }
        });
    }

    // Handle online status
    handleOnline() {
        window.apiUtils.showNotification('Соединение восстановлено', 'success');
    }

    // Handle offline status
    handleOffline() {
        window.apiUtils.showNotification('Нет интернет-соединения', 'warning');
    }

    // Handle visibility change
    handleVisibilityChange() {
        if (document.hidden) {
            // Tab is hidden
            console.log('App hidden');
        } else {
            // Tab is visible
            console.log('App visible');
            // Refresh data if needed
            this.refreshDataIfNeeded();
        }
    }

    // Handle window resize
    handleResize() {
        // Cart resize handling is done in cart.js
    }

    // Handle browser back/forward
    handlePopState(event) {
        // Handle single-page navigation if implemented
        console.log('Navigation state changed', event.state);
    }

    // Refresh data if tab was hidden for a while
    refreshDataIfNeeded() {
        const lastRefresh = localStorage.getItem('lastDataRefresh');
        const now = Date.now();
        const fiveMinutes = 5 * 60 * 1000;

        if (!lastRefresh || (now - parseInt(lastRefresh)) > fiveMinutes) {
            // Refresh products if on main page
            if (window.products && typeof window.products.loadProducts === 'function') {
                window.products.loadProducts();
            }

            localStorage.setItem('lastDataRefresh', now.toString());
        }
    }

    // Load popular subcategories from API
    async loadPopularCategories() {
        try {
            const response = await window.api.request('/api/v1/catalog/popular-subcategories', { auth: false });
            if (response && response.popular_subcategories) {
                this.updateCategoriesUI(response.popular_subcategories);
            }
        } catch (error) {
            console.error('Error loading popular subcategories:', error);
        }
    }

    // Update categories UI with subcategories data from API
    updateCategoriesUI(subcategories) {
        const categoriesGrid = document.querySelector('.categories-grid');
        if (!categoriesGrid || subcategories.length === 0) return;

        // Subcategory icons mapping
        const subcategoryIcons = {
            'smartphones': 'fa-mobile-alt',
            'iphone': 'fa-mobile-alt',
            'android': 'fa-mobile-alt',
            'laptops': 'fa-laptop',
            'macbook': 'fa-laptop',
            'gaming-laptops': 'fa-laptop',
            'tablets': 'fa-tablet-alt',
            'ipad': 'fa-tablet-alt',
            'headphones': 'fa-headphones',
            'wireless-headphones': 'fa-headphones',
            'watches': 'fa-clock',
            'apple-watch': 'fa-clock',
            'accessories': 'fa-plug',
            'chargers': 'fa-plug',
            'cases': 'fa-mobile-alt',
            'cables': 'fa-plug',
            'cameras': 'fa-camera',
            'gaming': 'fa-gamepad'
        };

        // Generate HTML for subcategories
        const categoriesHTML = subcategories.map(subcategory => {
            const iconClass = subcategoryIcons[subcategory.handle] || subcategoryIcons[subcategory.category_handle] || 'fa-mobile-alt';
            return `
                <a href="/ultra-catalog?subcategory=${subcategory.handle}" class="category-card">
                    <div class="category-icon">
                        <i class="fas ${iconClass}"></i>
                    </div>
                    <h3>${subcategory.name}</h3>
                    <p>${subcategory.product_count} товаров</p>
                </a>
            `;
        }).join('');

        categoriesGrid.innerHTML = categoriesHTML;
    }
}

// Utility functions for the main page
function scrollToProducts() {
    const productsSection = document.getElementById('productsSection');
    if (productsSection) {
        productsSection.scrollIntoView({ behavior: 'smooth' });
    }
}

function goToTop() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Search by category - redirect to catalog with category filter
function searchByCategory(categoryHandle) {
    window.location.href = `/ultra-catalog?category=${categoryHandle}`;
}

// Search by subcategory - redirect to catalog with subcategory filter
function searchBySubcategory(subcategoryHandle) {
    window.location.href = `/ultra-catalog?subcategory=${subcategoryHandle}`;
}

// Service Worker registration (for PWA features)
function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js')
            .then(registration => {
                console.log('Service Worker registered:', registration);
            })
            .catch(error => {
                console.log('Service Worker registration failed:', error);
            });
    }
}

// Performance monitoring
function trackPerformance() {
    // Track page load time
    window.addEventListener('load', () => {
        const navigation = performance.getEntriesByType('navigation')[0];
        const loadTime = navigation.loadEventEnd - navigation.fetchStart;
        console.log(`Page load time: ${loadTime}ms`);

        // Track to analytics if needed
        // analytics.track('page_load_time', { duration: loadTime });
    });

    // Track API response times
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
        const start = performance.now();
        const response = await originalFetch(...args);
        const duration = performance.now() - start;

        console.log(`API call to ${args[0]} took ${duration.toFixed(2)}ms`);
        return response;
    };
}

// Error boundary for unhandled errors
function setupErrorHandling() {
    window.addEventListener('error', (event) => {
        console.error('Unhandled error:', event.error);

        // Don't spam users with every error
        if (event.error && !event.error.message.includes('Network')) {
            window.apiUtils.showNotification('Произошла ошибка в приложении', 'error');
        }
    });

    window.addEventListener('unhandledrejection', (event) => {
        console.error('Unhandled promise rejection:', event.reason);

        // Already handled by API utils, but log for debugging
        if (event.reason && event.reason.message) {
            console.error('Promise rejection:', event.reason.message);
        }
    });
}

// Analytics helpers (placeholder for future implementation)
const analytics = {
    track(event, data) {
        console.log('Analytics event:', event, data);
        // Implement actual analytics tracking here
        // e.g., Google Analytics, Mixpanel, etc.
    },

    trackPageView(page) {
        this.track('page_view', { page });
    },

    trackPurchase(orderId, value) {
        this.track('purchase', { order_id: orderId, value });
    },

    trackSearch(query, results) {
        this.track('search', { query, results_count: results });
    }
};

// SEO helpers
function updatePageMeta(title, description) {
    document.title = title;

    let metaDescription = document.querySelector('meta[name="description"]');
    if (!metaDescription) {
        metaDescription = document.createElement('meta');
        metaDescription.name = 'description';
        document.head.appendChild(metaDescription);
    }
    metaDescription.content = description;
}

// Accessibility helpers
function setupAccessibility() {
    // Skip to main content link
    const skipLink = document.createElement('a');
    skipLink.href = '#main';
    skipLink.textContent = 'Перейти к основному содержимому';
    skipLink.className = 'skip-link';
    skipLink.style.cssText = `
        position: absolute;
        top: -40px;
        left: 6px;
        background: #000;
        color: #fff;
        padding: 8px;
        text-decoration: none;
        z-index: 1000;
        border-radius: 4px;
    `;

    skipLink.addEventListener('focus', () => {
        skipLink.style.top = '6px';
    });

    skipLink.addEventListener('blur', () => {
        skipLink.style.top = '-40px';
    });

    document.body.insertBefore(skipLink, document.body.firstChild);

    // High contrast mode detection
    const mediaQuery = window.matchMedia('(prefers-contrast: high)');
    if (mediaQuery.matches) {
        document.body.classList.add('high-contrast');
    }

    mediaQuery.addEventListener('change', (e) => {
        if (e.matches) {
            document.body.classList.add('high-contrast');
        } else {
            document.body.classList.remove('high-contrast');
        }
    });

    // Reduced motion preference
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionQuery.matches) {
        document.body.classList.add('reduced-motion');
    }

    motionQuery.addEventListener('change', (e) => {
        if (e.matches) {
            document.body.classList.add('reduced-motion');
        } else {
            document.body.classList.remove('reduced-motion');
        }
    });
}

// Device detection
const device = {
    isMobile: () => window.innerWidth <= 768,
    isTablet: () => window.innerWidth > 768 && window.innerWidth <= 1024,
    isDesktop: () => window.innerWidth > 1024,
    isTouchDevice: () => 'ontouchstart' in window || navigator.maxTouchPoints > 0,
    isIOS: () => /iPad|iPhone|iPod/.test(navigator.userAgent),
    isAndroid: () => /Android/.test(navigator.userAgent)
};

// Initialize the app when script loads
const app = new App();

// Setup additional features
setupErrorHandling();
setupAccessibility();
trackPerformance();

// Register service worker for PWA features
// registerServiceWorker();

// Expose useful globals for debugging
window.app = app;
window.analytics = analytics;
window.device = device;

console.log('Main app script loaded successfully');