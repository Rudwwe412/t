class LayoutLoader {
    static cache = new Map();

    static async fetchPartial(partialPath) {
        if (this.cache.has(partialPath)) {
            return this.cache.get(partialPath);
        }

        const response = await fetch(partialPath, { cache: 'no-cache' });
        if (!response.ok) {
            throw new Error(`Failed to load partial ${partialPath}: ${response.status}`);
        }

        const content = await response.text();
        this.cache.set(partialPath, content);
        return content;
    }

    static async renderInto(container, partialPath) {
        if (!container) {
            return false;
        }

        try {
            const html = await this.fetchPartial(partialPath);
            container.innerHTML = html;
            return true;
        } catch (error) {
            console.error(`Unable to render ${partialPath}`, error);
            container.innerHTML = '';
            return false;
        }
    }
}

class HeaderComponent {
    static partialPath = '/frontend/public/partials/header.html';

    static async init() {
        const container = document.getElementById('header-container');
        const success = await LayoutLoader.renderInto(container, this.partialPath);

        if (!success) {
            return;
        }

        document.dispatchEvent(new CustomEvent('layout:header-loaded', { detail: { container } }));

        if (window.auth && typeof window.auth.updateUI === 'function') {
            window.auth.updateUI();
        }

        if (window.cart && typeof window.cart.updateCartUI === 'function') {
            window.cart.updateCartUI();
        }
    }
}

class FooterComponent {
    static partialPath = '/frontend/public/partials/footer.html';

    static async init() {
        const container = document.getElementById('footer-container');
        const success = await LayoutLoader.renderInto(container, this.partialPath);

        if (success) {
            document.dispatchEvent(new CustomEvent('layout:footer-loaded', { detail: { container } }));
        }
    }
}

class ModalsComponent {
    static partialPath = '/frontend/public/partials/modals.html';

    static async init() {
        const container = document.getElementById('modals-container');
        const success = await LayoutLoader.renderInto(container, this.partialPath);

        if (success) {
            document.dispatchEvent(new CustomEvent('layout:modals-loaded', { detail: { container } }));
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    HeaderComponent.init().catch((error) => {
        console.error('Failed to initialize header component', error);
    });

    FooterComponent.init().catch((error) => {
        console.error('Failed to initialize footer component', error);
    });

    ModalsComponent.init().catch((error) => {
        console.error('Failed to initialize modals component', error);
    });
});

window.HeaderComponent = HeaderComponent;
window.FooterComponent = FooterComponent;
window.ModalsComponent = ModalsComponent;

// Function to go to wishlist section in profile
function goToWishlist() {
    // If already on profile page, just switch section
    if (window.location.pathname === '/profile' && window.profileManager) {
        const wishlistLink = document.querySelector('.profile-nav a[onclick*="wishlist"]');
        window.profileManager.showSection('wishlist', wishlistLink);
        return;
    }

    // Otherwise redirect to profile with wishlist section
    window.location.href = '/profile?section=wishlist';
}
