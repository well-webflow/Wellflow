import { defineConfig } from 'vitepress';

// The site is served at docs.heywellspring.com. heywellspring.com/apps/waterfall 301s here,
// because Waterfall's runtime prints that URL to the console on every site it runs on and
// changing it would mean a new npm release.
export default defineConfig({
  title: 'Wellspring Docs',
  description: 'Documentation for Wellspring, a Webflow App that adds functionality to a site through attributes.',
  cleanUrls: true,
  lastUpdated: true,

  themeConfig: {
    nav: [
      { text: 'Waterfall', link: '/waterfall/' },
      { text: 'heywellspring.com', link: 'https://heywellspring.com' },
    ],

    sidebar: {
      '/waterfall/': [
        {
          text: 'Waterfall',
          items: [{ text: 'Overview', link: '/waterfall/' }],
        },
      ],
    },

    // Built in, no account and no third party. Swap for Algolia only if this outgrows it.
    search: { provider: 'local' },

    editLink: {
      pattern: 'https://github.com/well-webflow/Wellspring/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },

    socialLinks: [{ icon: 'github', link: 'https://github.com/well-webflow/Wellspring' }],

    footer: {
      message: 'Wellspring is free to use.',
      copyright: '© Kevin Gerstner',
    },
  },
});
